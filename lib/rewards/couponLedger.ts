/**
 * lib/rewards/couponLedger.ts
 *
 * Every database read and write for coupons. Server only. The rules
 * themselves are pure, in ./coupons.ts.
 *
 * ── RACE SAFETY (section 9.4) ───────────────────────────────────────────────
 * Applying a coupon inside the booking transaction starts with a conditional
 * increment of Coupon.redemptionCount ("where count < maxRedemptions"). That is
 * what enforces the total limit, and it also takes the coupon's row lock, so a
 * second booking using the same coupon waits until this one commits. Only
 * then is the org's own use counted, which makes the per-org limit safe too.
 *
 * Cancelling a booking releases its redemption (APPLIED to RELEASED, once,
 * conditionally) and gives the count back, from syncShipmentRewards.
 * ────────────────────────────────────────────────────────────────────────────
 */

import "server-only";

import * as Sentry from "@sentry/nextjs";

import { prisma } from "@/utils/db";
import {
  CouponRedemptionStatus,
  Prisma,
  ShipmentStatus,
  type Coupon,
} from "@/generated/prisma";

import { REWARDS_CONFIG } from "./config";
import {
  couponAccountBlock,
  couponAccountMessage,
  couponBookingBlock,
  couponBookingMessage,
  couponDiscountFor,
  type CouponAccountFacts,
  type CouponBookingFacts,
  type CouponOffer,
  type CouponRule,
} from "./coupons";

type Tx = Prisma.TransactionClient;
type Db = Tx | typeof prisma;

/**
 * A coupon the server refused at booking. `message` is safe to show; the
 * booking rolls back and nothing is charged.
 */
export class CouponApplyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CouponApplyError";
  }
}

export const COUPON_CHANGED =
  "This offer changed while you were booking. Go back to the review step to see what applies now.";

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------

export function toCouponRule(c: Coupon): CouponRule {
  return {
    id: c.id,
    code: c.code,
    title: c.title,
    kind: c.kind,
    type: c.type,
    percentOff: c.percentOff,
    maxDiscountRupees: c.maxDiscountRupees,
    bonusMultiplier: c.bonusMultiplier === null ? null : Number(c.bonusMultiplier),
    bonusFlatPoints: c.bonusFlatPoints,
    mode: c.mode,
    countries: c.countries,
    minGrossTotal: c.minGrossTotal,
    validTo: c.validTo ? c.validTo.toISOString() : null,
    audience: c.audience,
    newOrgsOnly: c.newOrgsOnly,
    firstBookingOnly: c.firstBookingOnly,
    validFrom: c.validFrom,
    validToDate: c.validTo,
    maxRedemptions: c.maxRedemptions,
    maxPerOrg: c.maxPerOrg,
    redemptionCount: c.redemptionCount,
    isActive: c.isActive,
  };
}

/** The part of a rule the booking flow sees. Usage counts and audience stay here. */
export function toCouponOffer(rule: CouponRule): CouponOffer {
  return {
    id: rule.id,
    code: rule.code,
    title: rule.title,
    kind: rule.kind,
    type: rule.type,
    percentOff: rule.percentOff,
    maxDiscountRupees: rule.maxDiscountRupees,
    bonusMultiplier: rule.bonusMultiplier,
    bonusFlatPoints: rule.bonusFlatPoints,
    mode: rule.mode,
    countries: rule.countries,
    minGrossTotal: rule.minGrossTotal,
    validTo: rule.validTo,
  };
}

/** The fields that decide what a coupon gives. If any moved, the customer saw something else. */
function sameEffect(a: CouponRule, b: CouponRule): boolean {
  return (
    a.type === b.type &&
    a.percentOff === b.percentOff &&
    a.maxDiscountRupees === b.maxDiscountRupees &&
    a.bonusMultiplier === b.bonusMultiplier &&
    a.bonusFlatPoints === b.bonusFlatPoints
  );
}

// ---------------------------------------------------------------------------
// Account facts
// ---------------------------------------------------------------------------

/** Statuses that do not count as "a booking" for first booking offers. */
const NOT_A_BOOKING: ShipmentStatus[] = [ShipmentStatus.DRAFT, ShipmentStatus.PENDING_PAYMENT, ShipmentStatus.CANCELLED];

/** The org-wide facts every coupon needs, in two reads. */
async function orgHistory(db: Db, orgId: string, excludeShipmentId?: string) {
  const [delivered, booked] = await Promise.all([
    db.shipment.findFirst({ where: { orgId, status: ShipmentStatus.DELIVERED }, select: { id: true } }),
    db.shipment.findFirst({
      where: {
        orgId,
        status: { notIn: NOT_A_BOOKING },
        ...(excludeShipmentId ? { id: { not: excludeShipmentId } } : {}),
      },
      select: { id: true },
    }),
  ]);
  return { hasDelivered: delivered !== null, hasBooking: booked !== null };
}

async function factsFor(
  db: Db,
  params: { orgId: string; isBusinessAssociate: boolean; couponId: string; excludeShipmentId?: string },
): Promise<CouponAccountFacts> {
  const [history, assignment, orgUses] = await Promise.all([
    orgHistory(db, params.orgId, params.excludeShipmentId),
    db.couponAssignment.findUnique({
      where: { couponId_orgId: { couponId: params.couponId, orgId: params.orgId } },
      select: { id: true },
    }),
    db.couponRedemption.count({
      where: { couponId: params.couponId, orgId: params.orgId, status: CouponRedemptionStatus.APPLIED },
    }),
  ]);
  return {
    isBusinessAssociate: params.isBusinessAssociate,
    assigned: assignment !== null,
    hasDelivered: history.hasDelivered,
    hasBooking: history.hasBooking,
    orgUses,
  };
}

// ---------------------------------------------------------------------------
// Offers for the booking flow and the Rewards tab
// ---------------------------------------------------------------------------

/**
 * The assigned and auto-applied coupons this org can use right now, passed
 * through every account check. Public codes are never listed: the customer
 * types those.
 */
export async function listOffersForOrg(
  org: { id: string; isBusinessAssociate: boolean },
  now: Date = new Date(),
): Promise<CouponOffer[]> {
  const coupons = await prisma.coupon.findMany({
    where: {
      isActive: true,
      AND: [
        { OR: [{ validFrom: null }, { validFrom: { lte: now } }] },
        { OR: [{ validTo: null }, { validTo: { gte: now } }] },
      ],
      OR: [{ kind: "AUTO" }, { kind: "ASSIGNED", assignments: { some: { orgId: org.id } } }],
    },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  if (coupons.length === 0) return [];

  const [history, uses] = await Promise.all([
    orgHistory(prisma, org.id),
    prisma.couponRedemption.groupBy({
      by: ["couponId"],
      where: { orgId: org.id, status: CouponRedemptionStatus.APPLIED, couponId: { in: coupons.map((c) => c.id) } },
      _count: { _all: true },
    }),
  ]);
  const usesById = new Map(uses.map((u) => [u.couponId, u._count._all]));

  return coupons.flatMap((c) => {
    const rule = toCouponRule(c);
    const block = couponAccountBlock(
      rule,
      {
        isBusinessAssociate: org.isBusinessAssociate,
        // The query above only returns ASSIGNED coupons this org is on.
        assigned: true,
        hasDelivered: history.hasDelivered,
        hasBooking: history.hasBooking,
        orgUses: usesById.get(c.id) ?? 0,
      },
      now,
    );
    return block ? [] : [toCouponOffer(rule)];
  });
}

// ---------------------------------------------------------------------------
// Typed codes
// ---------------------------------------------------------------------------

/** True when this org has typed too many wrong codes in the last hour. */
export async function wrongCodeLimitReached(orgId: string, now: Date = new Date()): Promise<boolean> {
  const since = new Date(now.getTime() - 60 * 60 * 1000);
  const count = await prisma.couponCodeAttempt.count({ where: { orgId, createdAt: { gte: since } } });
  return count >= REWARDS_CONFIG.coupons.wrongCodesPerHour;
}

export async function recordWrongCode(orgId: string): Promise<void> {
  try {
    await prisma.couponCodeAttempt.create({ data: { orgId } });
  } catch (error) {
    Sentry.captureException(error, { level: "warning", tags: { location: "recordWrongCode" } });
  }
}

/** Drop attempt rows older than a day. Called by the daily rewards job. */
export async function pruneCodeAttempts(now: Date = new Date()): Promise<number> {
  const { count } = await prisma.couponCodeAttempt.deleteMany({
    where: { createdAt: { lt: new Date(now.getTime() - 24 * 60 * 60 * 1000) } },
  });
  return count;
}

export type CodeLookup =
  | { ok: true; offer: CouponOffer }
  /** `wrong` means the code does not exist, which counts towards the limit. */
  | { ok: false; message: string; wrong: boolean };

/**
 * Look up a typed code for this org and run the account checks. The booking
 * checks are the caller's, because they need the booking.
 */
export async function lookupCode(
  org: { id: string; isBusinessAssociate: boolean },
  code: string,
  now: Date = new Date(),
): Promise<CodeLookup> {
  const coupon = await prisma.coupon.findUnique({ where: { code } });
  // AUTO coupons have no code; an ASSIGNED one with a code still needs the org
  // on its list, which the account check below enforces.
  if (!coupon) return { ok: false, message: "That code doesn't exist. Check it and try again.", wrong: true };

  const rule = toCouponRule(coupon);
  const facts = await factsFor(prisma, { orgId: org.id, isBusinessAssociate: org.isBusinessAssociate, couponId: coupon.id });
  const block = couponAccountBlock(rule, facts, now);
  if (block) return { ok: false, message: couponAccountMessage(block, rule), wrong: false };
  return { ok: true, offer: toCouponOffer(rule) };
}

// ---------------------------------------------------------------------------
// Booking
// ---------------------------------------------------------------------------

export interface CouponRequest {
  couponId: string;
  /** Required for a PUBLIC coupon: the code the customer typed. */
  code?: string | null;
}

export interface CouponPlan {
  rule: CouponRule;
  /** Rupees off, tax inclusive. 0 for bonus points. */
  discount: number;
}

/**
 * Check a requested coupon before the booking transaction opens, so a refusal
 * costs nothing and the reward plan can use the coupon's boost. The
 * transaction checks it all again (applyCouponForBooking).
 */
export async function planCoupon(
  org: { id: string; isBusinessAssociate: boolean },
  request: CouponRequest,
  booking: CouponBookingFacts,
  now: Date = new Date(),
): Promise<CouponPlan> {
  const coupon = await prisma.coupon.findUnique({ where: { id: request.couponId } });
  if (!coupon) throw new CouponApplyError("This offer is no longer available. Remove it and book again.");

  const rule = toCouponRule(coupon);
  // A public code is only usable by someone who typed it.
  if (rule.kind === "PUBLIC" && (request.code ?? "") !== rule.code) {
    throw new CouponApplyError("Enter the code again on the review step.");
  }

  const facts = await factsFor(prisma, { orgId: org.id, isBusinessAssociate: org.isBusinessAssociate, couponId: rule.id });
  const accountBlock = couponAccountBlock(rule, facts, now);
  if (accountBlock) throw new CouponApplyError(couponAccountMessage(accountBlock, rule));

  const bookingBlock = couponBookingBlock(rule, booking);
  if (bookingBlock) throw new CouponApplyError(couponBookingMessage(bookingBlock, rule));

  return { rule, discount: couponDiscountFor(rule, booking).discount };
}

/**
 * Use the coupon on the booking, inside the booking transaction, after the
 * shipment row exists. Re-checks everything on rows read under the coupon's
 * lock, and refuses rather than give a different amount from the one planned.
 */
export async function applyCouponForBooking(
  tx: Tx,
  params: {
    org: { id: string; isBusinessAssociate: boolean };
    shipmentId: string;
    plan: CouponPlan;
    booking: CouponBookingFacts;
    bonusPoints: number;
    userId: string;
    userName: string | null;
    now?: Date;
  },
): Promise<void> {
  const now = params.now ?? new Date();
  const planned = params.plan.rule;

  // The lock, and the total limit, in one statement.
  const { count } = await tx.coupon.updateMany({
    where: {
      id: planned.id,
      isActive: true,
      ...(planned.maxRedemptions !== null ? { redemptionCount: { lt: planned.maxRedemptions } } : {}),
    },
    data: { redemptionCount: { increment: 1 } },
  });
  if (count === 0) throw new CouponApplyError("This code has just been fully used or switched off.");

  const coupon = await tx.coupon.findUnique({ where: { id: planned.id } });
  if (!coupon) throw new CouponApplyError(COUPON_CHANGED);
  const rule = toCouponRule(coupon);
  if (!sameEffect(rule, planned)) throw new CouponApplyError(COUPON_CHANGED);

  const facts = await factsFor(tx, {
    orgId: params.org.id,
    isBusinessAssociate: params.org.isBusinessAssociate,
    couponId: rule.id,
    excludeShipmentId: params.shipmentId,
  });
  // maxRedemptions was enforced by the increment above; the count now includes
  // this booking, so the pure check must not count it again.
  const block = couponAccountBlock({ ...rule, maxRedemptions: null }, facts, now);
  if (block) throw new CouponApplyError(couponAccountMessage(block, rule));

  const bookingBlock = couponBookingBlock(rule, params.booking);
  if (bookingBlock) throw new CouponApplyError(couponBookingMessage(bookingBlock, rule));

  const discount = couponDiscountFor(rule, params.booking).discount;
  if (discount !== params.plan.discount) throw new CouponApplyError(COUPON_CHANGED);

  await tx.couponRedemption.create({
    data: {
      couponId: rule.id,
      orgId: params.org.id,
      shipmentId: params.shipmentId,
      discountAmount: new Prisma.Decimal(discount.toFixed(2)),
      bonusPoints: Math.max(0, params.bonusPoints),
      createdByUserId: params.userId,
      createdByName: params.userName,
    },
  });
}

/**
 * Give a cancelled booking's coupon use back (section 9.4). Idempotent: the
 * redemption moves APPLIED to RELEASED once, and only that move gives the
 * count back. The customer can use the coupon again if it is still valid.
 */
export async function releaseCouponForShipment(shipmentId: string, now: Date = new Date()): Promise<boolean> {
  const redemption = await prisma.couponRedemption.findFirst({
    where: { shipmentId, status: CouponRedemptionStatus.APPLIED },
    select: { id: true, couponId: true },
  });
  if (!redemption) return false;

  return prisma.$transaction(async (tx) => {
    const { count } = await tx.couponRedemption.updateMany({
      where: { id: redemption.id, status: CouponRedemptionStatus.APPLIED },
      data: { status: CouponRedemptionStatus.RELEASED, releasedAt: now },
    });
    if (count === 0) return false;
    await tx.coupon.updateMany({
      where: { id: redemption.couponId, redemptionCount: { gt: 0 } },
      data: { redemptionCount: { decrement: 1 } },
    });
    return true;
  });
}
