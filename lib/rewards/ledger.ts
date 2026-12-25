/**
 * lib/rewards/ledger.ts
 *
 * Every write to the points ledger. Server only.
 *
 * ── THE SHAPE ───────────────────────────────────────────────────────────────
 * A booking gets one EARN row, written PENDING inside the booking transaction.
 * After that, the row's status is driven by ONE function, syncShipmentRewards,
 * which reads the shipment as it is now and moves the row to where it should be
 * (lib/rewards/earn.ts desiredEarnState). Every place that changes a shipment's
 * status or payment calls it after its own write commits:
 *
 *   ops status change          actions/book/companySideBookings.action.ts
 *   carrier tracking           lib/booking/domesticStatusTransition.ts
 *   hub payment / write-off    actions/wallet/paymentCollection.action.ts
 *
 * It runs AFTER the commit, not inside the caller's transaction, on purpose: a
 * rewards fault must never fail a status change or a payment. Because it reads
 * current state rather than reacting to an event, it is idempotent, and the
 * daily job (lib/inngest/functions/rewardsDaily.ts) re-runs it over anything
 * left out of step, so a missed call heals within a day.
 *
 * Every transition is a conditional update on the row's current status, so two
 * syncs racing on one booking move the balance once.
 * ────────────────────────────────────────────────────────────────────────────
 */

import "server-only";

import * as Sentry from "@sentry/nextjs";

import { prisma } from "@/utils/db";
import {
  Prisma,
  RewardTxnStatus,
  RewardTxnType,
  ShipmentMode,
  ShipmentStatus,
} from "@/generated/prisma";
import { taxTreatmentFor } from "@/lib/invoices/tax/config";
import { decryptAadhaar } from "@/lib/kyc/aadhaarVault";

import { computeRewardBase } from "./base";
import { BONUS_KEY } from "./config";
import {
  addMonths,
  anniversaryYearDue,
  computeEarn,
  desiredEarnState,
  milestonesDue,
} from "./earn";
import { releaseCouponForShipment } from "./couponLedger";
import { campaignForOrg } from "./campaignLedger";
import { topUpBonusFor } from "./campaigns";
import { orgIdentityHashes } from "./identity";
import { getRewardsConfig } from "./liveConfig";
import { notifyAdjustment, notifyBonus, notifyPointsUnlocked, type BonusNoticeKind } from "./notify";
import { istMonth } from "./score";
import { earnTierFor, expiryMonthsFor } from "./tiers";
import {
  checkRedemption,
  computeRedeemLimits,
  planFifo,
  redeemLimitMessage,
  refundExpiry,
  type RedeemLimitInput,
} from "./redeem";
import {
  rewardsActiveFor,
  rewardsEnabled,
  rewardsIdentitySecret,
  rewardsProgramStart,
  rewardsTopUpBonusActiveFor,
} from "./flags";

type Tx = Prisma.TransactionClient;

/** Batch types: positive rows that carry a balance. */
export const BATCH_TYPES: RewardTxnType[] = [
  RewardTxnType.EARN,
  RewardTxnType.WELCOME_BONUS,
  RewardTxnType.MILESTONE_BONUS,
  RewardTxnType.ANNIVERSARY_BONUS,
  RewardTxnType.TOPUP_BONUS,
  RewardTxnType.COUPON_BONUS,
  RewardTxnType.REDEEM_REFUND,
  RewardTxnType.ADJUSTMENT_CREDIT,
];

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

async function ensureAccount(tx: Tx, orgId: string) {
  return tx.rewardAccount.upsert({
    where: { orgId },
    create: { orgId },
    update: {},
    select: { id: true },
  });
}

// ---------------------------------------------------------------------------
// Booking
// ---------------------------------------------------------------------------

export interface BookingEarnPlan {
  rewardBase: number;
  points: number;
  ratePct: number;
  paymentFactor: number;
  /** How many of `points` a bonus points coupon added. */
  boostPoints: number;
  /** The tier the booking earns in ("INTERIM" while tiers are off). */
  tierKey: string;
  /** The campaign that boosted it, and how many points that added. */
  campaignId: string | null;
  campaignPoints: number;
  configVersion: string;
}

/**
 * Work out what a booking earns: the org's tier (or the interim rate), any
 * live campaign, any bonus points coupon. Runs before the booking transaction
 * opens. Null when the org does not take part, in which case the booking
 * writes no reward columns at all.
 *
 * Never throws: a bad snapshot is reported and the booking goes ahead without
 * points rather than failing.
 */
export async function planBookingEarn(params: {
  org: { id: string; clerkOrgId: string; isBusinessAssociate: boolean };
  mode: ShipmentMode;
  serviceTotal: number;
  charges: unknown;
  firstMileCharge: number;
  payAtHub: boolean;
  /** Coupon plus points taken off, tax inclusive. Shrinks the base pro rata. */
  discountTotal?: number;
  /** A bonus points coupon's boost (section 9). */
  boost?: { multiplier?: number | null; flatPoints?: number | null } | null;
  now?: Date;
}): Promise<BookingEarnPlan | null> {
  if (!rewardsActiveFor(params.org)) return null;

  try {
    const now = params.now ?? new Date();
    const config = await getRewardsConfig();
    const tier = await earnTierFor(params.org.id, config, now);
    const campaign = await campaignForOrg(params.org.id, {
      isBusinessAssociate: params.org.isBusinessAssociate,
      payAtHub: params.payAtHub,
      tierKey: tier.key,
      now,
    });

    const charges = Array.isArray(params.charges)
      ? params.charges.flatMap((c) => {
          if (!c || typeof c !== "object") return [];
          const r = c as Record<string, unknown>;
          return [{ name: typeof r.name === "string" ? r.name : "", amount: Number(r.amount) }];
        })
      : [];

    const base = computeRewardBase({
      serviceTotal: params.serviceTotal,
      charges,
      firstMileCharge: params.firstMileCharge,
      gstRatePercent: taxTreatmentFor(params.mode).ratePercent,
      discountTotal: params.discountTotal,
    });

    if (base.usedFallback) {
      Sentry.addBreadcrumb({
        level: "warning",
        category: "rewards",
        message: "Reward base used the fallback: no charge line read as freight",
        data: { names: charges.map((c) => c.name) },
      });
    }

    const earn = computeEarn({
      rewardBase: base.amount,
      tierRatePct: tier.ratePct,
      payAtHub: params.payAtHub,
      boost: params.boost,
      campaignMultiplier: campaign?.multiplier,
      config,
    });

    return {
      rewardBase: base.amount,
      points: earn.points,
      ratePct: earn.ratePct,
      paymentFactor: earn.paymentFactor,
      boostPoints: earn.boostPoints,
      tierKey: tier.key,
      campaignId: campaign && earn.campaignPoints > 0 ? campaign.id : null,
      campaignPoints: earn.campaignPoints,
      configVersion: config.version,
    };
  } catch (error) {
    Sentry.captureException(error, { level: "warning", tags: { location: "planBookingEarn" } });
    return null;
  }
}

/**
 * Write the PENDING earn, inside the booking transaction. The shipment's own
 * rewardBaseAmount and pointsEarned are set by the caller on create.
 */
export async function writeBookingEarn(
  tx: Tx,
  params: { orgId: string; shipmentId: string; plan: BookingEarnPlan; couponId?: string | null },
): Promise<void> {
  const { plan } = params;
  if (plan.points <= 0) return;

  const account = await ensureAccount(tx, params.orgId);

  await tx.rewardTransaction.create({
    data: {
      accountId: account.id,
      orgId: params.orgId,
      shipmentId: params.shipmentId,
      type: RewardTxnType.EARN,
      status: RewardTxnStatus.PENDING,
      points: plan.points,
      tierAtEarn: plan.tierKey,
      earnRatePctApplied: new Prisma.Decimal(plan.ratePct.toFixed(3)),
      paymentFactorApplied: new Prisma.Decimal(plan.paymentFactor.toFixed(3)),
      rewardBaseApplied: new Prisma.Decimal(plan.rewardBase.toFixed(2)),
      configVersionUsed: plan.configVersion,
      ...(params.couponId && plan.boostPoints > 0
        ? { couponId: params.couponId, couponBonusPoints: plan.boostPoints }
        : {}),
      ...(plan.campaignId ? { campaignId: plan.campaignId, campaignBonusPoints: plan.campaignPoints } : {}),
    },
  });

  await tx.rewardAccount.update({
    where: { id: account.id },
    data: { pendingPoints: { increment: plan.points } },
  });
}

// ---------------------------------------------------------------------------
// Redemption (section 8)
// ---------------------------------------------------------------------------

/**
 * A redemption the server refused. `message` is safe to show the customer; the
 * booking transaction rolls back and nothing is charged.
 */
export class PointsRedemptionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PointsRedemptionError";
  }
}

const BALANCE_CHANGED =
  "Your points balance changed while you were booking. Go back to the review step to see what you can use now.";

/**
 * Spend points on a booking, inside the booking transaction (section 8.2).
 *
 * Nothing the browser sent is trusted beyond the number asked for. The limits
 * are worked out again here from the balance as it is inside this transaction,
 * and if the request no longer fits, the booking is refused rather than charged
 * a different amount from the one the customer confirmed.
 *
 * Race safety is the wallet's pattern: the account row is decremented with a
 * conditional update, so of two bookings spending the same points the second
 * finds the balance gone and fails. That update also takes the row lock, which
 * holds off any other redemption for this org until the batches below are
 * spent.
 */
export async function redeemPointsForBooking(
  tx: Tx,
  params: {
    orgId: string;
    shipmentId: string;
    requested: number;
    limits: Omit<RedeemLimitInput, "availablePoints">;
    userId: string;
    userName: string | null;
    configVersion: string;
  },
): Promise<number> {
  const { requested } = params;
  if (requested === 0) return 0;

  const account = await tx.rewardAccount.findUnique({
    where: { orgId: params.orgId },
    select: { id: true, availablePoints: true },
  });

  const limits = computeRedeemLimits({ ...params.limits, availablePoints: account?.availablePoints ?? 0 });
  const check = checkRedemption(requested, limits);
  if (!check.ok) {
    throw new PointsRedemptionError(
      check.reason === "OVER_MAX" || check.reason === "NO_BALANCE"
        ? BALANCE_CHANGED
        : redeemLimitMessage(limits) ?? BALANCE_CHANGED,
    );
  }
  if (!account) throw new PointsRedemptionError(BALANCE_CHANGED);

  const points = check.points;

  const { count } = await tx.rewardAccount.updateMany({
    where: { id: account.id, availablePoints: { gte: points } },
    data: { availablePoints: { decrement: points }, lifetimeRedeemed: { increment: points } },
  });
  if (count === 0) throw new PointsRedemptionError(BALANCE_CHANGED);

  const batches = await tx.rewardTransaction.findMany({
    where: {
      accountId: account.id,
      status: RewardTxnStatus.AVAILABLE,
      remainingPoints: { gt: 0 },
      type: { in: BATCH_TYPES },
    },
    select: { id: true, remainingPoints: true, expiresAt: true, createdAt: true },
  });

  const plan = planFifo(batches, points);
  if (!plan) {
    // The cached balance said yes and the batches say no: a ledger bug, not a
    // customer problem. Refuse, and make sure someone hears about it.
    Sentry.captureMessage("Reward batches do not cover the cached balance", {
      level: "error",
      extra: { orgId: params.orgId, points, batchTotal: batches.reduce((a, b) => a + b.remainingPoints, 0) },
    });
    throw new PointsRedemptionError(BALANCE_CHANGED);
  }

  const byId = new Map(batches.map((b) => [b.id, b]));
  for (const step of plan) {
    const batch = byId.get(step.batchId)!;
    const left = batch.remainingPoints - step.points;
    // Conditional on the exact amount read above, so a batch the expiry job
    // touched in between is caught rather than overspent.
    const moved = await tx.rewardTransaction.updateMany({
      where: { id: batch.id, status: RewardTxnStatus.AVAILABLE, remainingPoints: batch.remainingPoints },
      data: left === 0 ? { remainingPoints: 0, status: RewardTxnStatus.CONSUMED } : { remainingPoints: left },
    });
    if (moved.count === 0) throw new PointsRedemptionError(BALANCE_CHANGED);
  }

  const redeem = await tx.rewardTransaction.create({
    data: {
      accountId: account.id,
      orgId: params.orgId,
      shipmentId: params.shipmentId,
      type: RewardTxnType.REDEEM,
      status: RewardTxnStatus.CONSUMED,
      points,
      configVersionUsed: params.configVersion,
      createdByUserId: params.userId,
      createdByName: params.userName,
    },
    select: { id: true },
  });

  await tx.rewardRedemptionAllocation.createMany({
    data: plan.map((step) => ({ redeemTxnId: redeem.id, batchTxnId: step.batchId, points: step.points })),
  });

  return points;
}

/**
 * Give a cancelled booking's points back, each to the batch it came from
 * (section 8.5). A batch that has expired, or would within
 * refundMinValidityDays, gets that long again. Idempotent: the REDEEM row moves
 * CONSUMED to VOIDED once, conditionally, and only that move refunds.
 */
async function refundRedemption(
  redeem: { id: string; accountId: string; points: number },
  now: Date,
): Promise<boolean> {
  const config = await getRewardsConfig();
  return prisma.$transaction(async (tx) => {
    const { count } = await tx.rewardTransaction.updateMany({
      where: { id: redeem.id, status: RewardTxnStatus.CONSUMED },
      data: { status: RewardTxnStatus.VOIDED, voidedAt: now, voidReason: "Shipment cancelled, points returned" },
    });
    if (count === 0) return false;

    const allocations = await tx.rewardRedemptionAllocation.findMany({
      where: { redeemTxnId: redeem.id, refundedAt: null },
      select: { id: true, points: true, batchTxn: { select: { id: true, expiresAt: true } } },
    });

    let total = 0;
    for (const a of allocations) {
      await tx.rewardTransaction.update({
        where: { id: a.batchTxn.id },
        data: {
          remainingPoints: { increment: a.points },
          status: RewardTxnStatus.AVAILABLE,
          expiresAt: refundExpiry(a.batchTxn.expiresAt, now, config.redeem.refundMinValidityDays),
        },
      });
      total += a.points;
    }

    await tx.rewardRedemptionAllocation.updateMany({
      where: { redeemTxnId: redeem.id, refundedAt: null },
      data: { refundedAt: now },
    });

    if (total !== redeem.points) {
      Sentry.captureMessage("Redemption allocations do not add up to the redemption", {
        level: "error",
        extra: { redeemTxnId: redeem.id, points: redeem.points, allocated: total },
      });
    }

    await tx.rewardAccount.update({
      where: { id: redeem.accountId },
      data: { availablePoints: { increment: total }, lifetimeRedeemed: { decrement: total } },
    });
    return true;
  });
}

// ---------------------------------------------------------------------------
// Vesting and voiding
// ---------------------------------------------------------------------------

export type SyncResult = "UNCHANGED" | "VESTED" | "VOIDED" | "RESTORED" | "SKIPPED";

/**
 * Bring a booking's earn in line with the shipment, then pay any delivery
 * bonuses it unlocked. Never throws; safe to call from anywhere, any number of
 * times.
 */
export async function syncShipmentRewards(shipmentId: string, now: Date = new Date()): Promise<SyncResult> {
  if (!rewardsEnabled()) return "SKIPPED";

  try {
    const shipment = await prisma.shipment.findUnique({
      where: { id: shipmentId },
      select: {
        orgId: true,
        shipmentNumber: true,
        status: true,
        paymentDeferred: true,
        paymentCollectionStatus: true,
        rewardTransactions: {
          where: { type: { in: [RewardTxnType.EARN, RewardTxnType.REDEEM] } },
          select: { id: true, accountId: true, type: true, status: true, points: true },
        },
      },
    });
    if (!shipment) return "SKIPPED";

    await syncRedemption(shipmentId, shipment.status, shipment.rewardTransactions, now);
    if (shipment.status === ShipmentStatus.CANCELLED) {
      await releaseCouponForShipment(shipmentId, now);
    }

    const earn = shipment.rewardTransactions.find((t) => t.type === RewardTxnType.EARN);
    if (!earn) return "SKIPPED";

    const desired = desiredEarnState(shipment);
    const result = await moveEarn({ ...earn, orgId: shipment.orgId, shipmentId, shipmentNumber: shipment.shipmentNumber }, desired, now);

    if (shipment.status === ShipmentStatus.DELIVERED) {
      await grantDeliveryBonuses(shipment.orgId, now);
    }
    return result;
  } catch (error) {
    Sentry.captureException(error, { level: "warning", tags: { location: "syncShipmentRewards" }, extra: { shipmentId } });
    return "SKIPPED";
  }
}

/**
 * A cancelled booking gets its spent points back. A write-off does not: the
 * customer used them, and only the cash part went unpaid.
 *
 * Undoing a cancellation does NOT take refunded points again, because by then
 * they may be spent on something else. It is reported instead, for an admin to
 * adjust by hand if it matters.
 */
async function syncRedemption(
  shipmentId: string,
  status: ShipmentStatus,
  rows: { id: string; accountId: string; type: RewardTxnType; status: RewardTxnStatus; points: number }[],
  now: Date,
): Promise<void> {
  const redeem = rows.find((t) => t.type === RewardTxnType.REDEEM);
  if (!redeem) return;

  if (status === ShipmentStatus.CANCELLED && redeem.status === RewardTxnStatus.CONSUMED) {
    await refundRedemption(redeem, now);
    return;
  }

  if (status !== ShipmentStatus.CANCELLED && redeem.status === RewardTxnStatus.VOIDED) {
    Sentry.captureMessage("Cancellation undone on a booking whose points were already returned", {
      level: "warning",
      tags: { location: "syncRedemption" },
      extra: { shipmentId, points: redeem.points },
    });
  }
}

async function moveEarn(
  earn: {
    id: string;
    accountId: string;
    status: RewardTxnStatus;
    points: number;
    orgId: string;
    shipmentId: string;
    shipmentNumber: string;
  },
  desired: "PENDING" | "AVAILABLE" | "VOIDED",
  now: Date,
): Promise<SyncResult> {
  const p = earn.points;

  if (earn.status === RewardTxnStatus.PENDING && desired === "AVAILABLE") {
    // Expiry from the tier the org is in as the batch vests, frozen on it
    // (section 5.2): a later drop never shortens points already earned.
    const expiresAt = addMonths(now, await expiryMonthsFor(earn.orgId, await getRewardsConfig(), now));
    const result = await prisma.$transaction(async (tx) => {
      const { count } = await tx.rewardTransaction.updateMany({
        where: { id: earn.id, status: RewardTxnStatus.PENDING },
        data: {
          status: RewardTxnStatus.AVAILABLE,
          remainingPoints: p,
          vestedAt: now,
          expiresAt,
        },
      });
      if (count === 0) return "UNCHANGED";
      await tx.rewardAccount.update({
        where: { id: earn.accountId },
        data: {
          pendingPoints: { decrement: p },
          availablePoints: { increment: p },
          lifetimeEarned: { increment: p },
        },
      });
      return "VESTED" as const;
    });
    if (result === "VESTED") {
      await notifyPointsUnlocked({
        orgId: earn.orgId,
        earnTxnId: earn.id,
        points: p,
        shipmentId: earn.shipmentId,
        shipmentNumber: earn.shipmentNumber,
        expiresAt,
      });
    }
    return result;
  }

  if (earn.status === RewardTxnStatus.PENDING && desired === "VOIDED") {
    return prisma.$transaction(async (tx) => {
      const { count } = await tx.rewardTransaction.updateMany({
        where: { id: earn.id, status: RewardTxnStatus.PENDING },
        data: { status: RewardTxnStatus.VOIDED, voidedAt: now, voidReason: "Shipment cancelled or not paid" },
      });
      if (count === 0) return "UNCHANGED";
      await tx.rewardAccount.update({
        where: { id: earn.accountId },
        data: { pendingPoints: { decrement: p } },
      });
      return "VOIDED";
    });
  }

  // A cancellation undone by ops, or a written-off balance that was paid after
  // all. The points come back as pending and vest normally (section 7).
  if (earn.status === RewardTxnStatus.VOIDED && desired !== "VOIDED") {
    const restored = await prisma.$transaction(async (tx) => {
      const { count } = await tx.rewardTransaction.updateMany({
        where: { id: earn.id, status: RewardTxnStatus.VOIDED },
        data: { status: RewardTxnStatus.PENDING, voidedAt: null, voidReason: null },
      });
      if (count === 0) return false;
      await tx.rewardAccount.update({
        where: { id: earn.accountId },
        data: { pendingPoints: { increment: p } },
      });
      return true;
    });
    if (!restored) return "UNCHANGED";
    if (desired === "AVAILABLE") {
      await moveEarn({ ...earn, status: RewardTxnStatus.PENDING }, desired, now);
    }
    return "RESTORED";
  }

  return "UNCHANGED";
}

// ---------------------------------------------------------------------------
// Bonuses
// ---------------------------------------------------------------------------

export type BonusOutcome = "GRANTED" | "ALREADY" | "NEEDS_KYC" | "CLAIMED_ELSEWHERE" | "NOT_CONFIGURED";

/** The identity hashes for an org, or null when there is no secret configured. */
export async function identityHashesForOrg(orgId: string): Promise<string[] | null> {
  const secret = rewardsIdentitySecret();
  if (!secret) return null;

  const org = await prisma.org.findUnique({
    where: { id: orgId },
    select: { panNumber: true, gstin: true, aadhaarEncrypted: true },
  });
  if (!org) return [];

  return orgIdentityHashes(
    { panNumber: org.panNumber, gstin: org.gstin, aadhaar: decryptAadhaar(org.aadhaarEncrypted) },
    secret,
  );
}

async function grantBonus(params: {
  orgId: string;
  type: RewardTxnType;
  bonusKey: string;
  points: number;
  notes: string;
  requireIdentity: boolean;
  now: Date;
  notice: { kind: BonusNoticeKind; detail?: number };
}): Promise<BonusOutcome> {
  if (params.points <= 0) return "ALREADY";
  const config = await getRewardsConfig();
  const expiryMonths = await expiryMonthsFor(params.orgId, config, params.now);

  const existing = await prisma.rewardTransaction.findUnique({
    where: { orgId_bonusKey: { orgId: params.orgId, bonusKey: params.bonusKey } },
    select: { id: true },
  });
  if (existing) return "ALREADY";

  let hashes: string[] = [];
  if (params.requireIdentity) {
    const found = await identityHashesForOrg(params.orgId);
    if (found === null) {
      Sentry.captureMessage("REWARDS_IDENTITY_HMAC_SECRET is not set; one-time bonuses are on hold.", { level: "warning" });
      return "NOT_CONFIGURED";
    }
    if (found.length === 0) return "NEEDS_KYC";
    hashes = found;

    const elsewhere = await prisma.rewardIdentityClaim.findFirst({
      where: { claimKey: params.bonusKey, identityHash: { in: hashes }, orgId: { not: params.orgId } },
      select: { id: true },
    });
    if (elsewhere) return "CLAIMED_ELSEWHERE";
  }

  try {
    const txnId = await prisma.$transaction(async (tx) => {
      const account = await ensureAccount(tx, params.orgId);

      if (hashes.length > 0) {
        await tx.rewardIdentityClaim.createMany({
          data: hashes.map((identityHash) => ({ claimKey: params.bonusKey, identityHash, orgId: params.orgId })),
        });
      }

      const row = await tx.rewardTransaction.create({
        data: {
          accountId: account.id,
          orgId: params.orgId,
          type: params.type,
          status: RewardTxnStatus.AVAILABLE,
          points: params.points,
          remainingPoints: params.points,
          bonusKey: params.bonusKey,
          vestedAt: params.now,
          expiresAt: addMonths(params.now, expiryMonths),
          configVersionUsed: config.version,
          notes: params.notes,
        },
        select: { id: true },
      });

      await tx.rewardAccount.update({
        where: { id: account.id },
        data: { availablePoints: { increment: params.points }, lifetimeEarned: { increment: params.points } },
      });
      return row.id;
    });
    await notifyBonus({ orgId: params.orgId, txnId, kind: params.notice.kind, points: params.points, detail: params.notice.detail });
    return "GRANTED";
  } catch (error) {
    // Two runs racing on the same bonus, or two orgs on the same identity: the
    // unique constraints let exactly one through and roll the other back whole.
    if (isUniqueViolation(error)) return "ALREADY";
    throw error;
  }
}

/**
 * Welcome bonus and milestones, checked after a delivery.
 *
 * Welcome: the org's first rewards-earning booking that is delivered (and paid,
 * for pay at hub). Existing customers get it on their first booking after
 * launch, which doubles as the launch gift.
 */
export async function grantDeliveryBonuses(orgId: string, now: Date = new Date()): Promise<void> {
  const start = rewardsProgramStart();
  if (!start) return;

  const org = await prisma.org.findUnique({ where: { id: orgId }, select: { id: true, clerkOrgId: true } });
  if (!org || !rewardsActiveFor(org)) return;

  const hasVestedEarn = await prisma.rewardTransaction.findFirst({
    where: { orgId, type: RewardTxnType.EARN, status: { in: [RewardTxnStatus.AVAILABLE, RewardTxnStatus.CONSUMED, RewardTxnStatus.EXPIRED] } },
    select: { id: true },
  });
  const config = await getRewardsConfig();
  if (hasVestedEarn) {
    await grantBonus({
      orgId,
      type: RewardTxnType.WELCOME_BONUS,
      bonusKey: BONUS_KEY.welcome,
      points: config.welcomeBonus,
      notes: "Welcome bonus",
      requireIdentity: true,
      now,
      notice: { kind: "WELCOME" },
    });
  }

  const [deliveredCount, deliveredBeforeLaunch, awarded] = await Promise.all([
    prisma.shipment.count({ where: { orgId, status: ShipmentStatus.DELIVERED } }),
    prisma.shipment.count({
      where: {
        orgId,
        status: ShipmentStatus.DELIVERED,
        statusHistory: { some: { toStatus: ShipmentStatus.DELIVERED, createdAt: { lt: start } } },
      },
    }),
    prisma.rewardTransaction.findMany({
      where: { orgId, type: RewardTxnType.MILESTONE_BONUS },
      select: { bonusKey: true },
    }),
  ]);

  const alreadyAwarded = new Set(
    awarded.map((a) => Number(a.bonusKey?.split(":")[1])).filter((n) => Number.isFinite(n)),
  );

  for (const milestone of milestonesDue({ deliveredCount, deliveredBeforeLaunch, alreadyAwarded, milestones: config.milestones })) {
    await grantBonus({
      orgId,
      type: RewardTxnType.MILESTONE_BONUS,
      bonusKey: BONUS_KEY.milestone(milestone.threshold),
      points: milestone.points,
      notes: `${milestone.threshold} shipments delivered`,
      requireIdentity: false,
      now,
      notice: { kind: "MILESTONE", detail: milestone.threshold },
    });
  }
}

/**
 * Anniversary of the org's first delivered shipment, if it shipped with us in
 * the past 12 months (section 12.3). Run daily.
 */
export async function grantAnniversaryIfDue(orgId: string, now: Date = new Date()): Promise<BonusOutcome | null> {
  const first = await prisma.shipmentStatusEvent.findFirst({
    where: { toStatus: ShipmentStatus.DELIVERED, shipment: { orgId } },
    orderBy: { createdAt: "asc" },
    select: { createdAt: true },
  });
  if (!first) return null;

  const year = anniversaryYearDue(first.createdAt, now);
  if (year === null) return null;

  const recent = await prisma.shipmentStatusEvent.findFirst({
    where: { toStatus: ShipmentStatus.DELIVERED, shipment: { orgId }, createdAt: { gte: addMonths(now, -12) } },
    select: { id: true },
  });
  if (!recent) return null;

  const config = await getRewardsConfig();
  const years = year - new Date(first.createdAt).getUTCFullYear();
  return grantBonus({
    orgId,
    type: RewardTxnType.ANNIVERSARY_BONUS,
    bonusKey: BONUS_KEY.anniversary(year),
    points: config.anniversaryBonus,
    notes: `${years} year anniversary`,
    requireIdentity: true,
    now,
    notice: { kind: "ANNIVERSARY", detail: years },
  });
}

// ---------------------------------------------------------------------------
// Expiry and reconciliation
// ---------------------------------------------------------------------------

/** Expire every AVAILABLE batch past its date. Returns how many points expired. */
export async function expireDueBatches(now: Date = new Date(), limit = 500): Promise<number> {
  const config = await getRewardsConfig();
  const due = await prisma.rewardTransaction.findMany({
    where: {
      status: RewardTxnStatus.AVAILABLE,
      expiresAt: { lte: now },
      remainingPoints: { gt: 0 },
      type: { in: BATCH_TYPES },
    },
    select: { id: true, accountId: true, orgId: true, remainingPoints: true },
    take: limit,
  });

  let expired = 0;
  for (const batch of due) {
    const moved = await prisma.$transaction(async (tx) => {
      const { count } = await tx.rewardTransaction.updateMany({
        where: { id: batch.id, status: RewardTxnStatus.AVAILABLE, remainingPoints: batch.remainingPoints },
        data: { status: RewardTxnStatus.EXPIRED, remainingPoints: 0 },
      });
      if (count === 0) return 0;

      await tx.rewardTransaction.create({
        data: {
          accountId: batch.accountId,
          orgId: batch.orgId,
          type: RewardTxnType.EXPIRE,
          status: RewardTxnStatus.EXPIRED,
          points: batch.remainingPoints,
          sourceTxnId: batch.id,
          configVersionUsed: config.version,
        },
      });
      await tx.rewardAccount.update({
        where: { id: batch.accountId },
        data: {
          availablePoints: { decrement: batch.remainingPoints },
          lifetimeExpired: { increment: batch.remainingPoints },
        },
      });
      return batch.remainingPoints;
    });
    expired += moved;
  }
  return expired;
}

export interface LedgerMismatch {
  accountId: string;
  orgId: string;
  cached: { available: number; pending: number };
  ledger: { available: number; pending: number };
}

/**
 * Compare every account's cached balances with the ledger. Reports, never
 * corrects: a mismatch means a bug, and silently rewriting the cache would
 * bury it.
 */
export async function findLedgerMismatches(): Promise<LedgerMismatch[]> {
  const [accounts, available, pending] = await Promise.all([
    prisma.rewardAccount.findMany({ select: { id: true, orgId: true, availablePoints: true, pendingPoints: true } }),
    prisma.rewardTransaction.groupBy({
      by: ["accountId"],
      where: { status: RewardTxnStatus.AVAILABLE, type: { in: BATCH_TYPES } },
      _sum: { remainingPoints: true },
    }),
    prisma.rewardTransaction.groupBy({
      by: ["accountId"],
      where: { status: RewardTxnStatus.PENDING, type: { in: BATCH_TYPES } },
      _sum: { points: true },
    }),
  ]);

  const availableBy = new Map(available.map((r) => [r.accountId, r._sum.remainingPoints ?? 0]));
  const pendingBy = new Map(pending.map((r) => [r.accountId, r._sum.points ?? 0]));

  return accounts.flatMap((a) => {
    const ledger = { available: availableBy.get(a.id) ?? 0, pending: pendingBy.get(a.id) ?? 0 };
    if (ledger.available === a.availablePoints && ledger.pending === a.pendingPoints) return [];
    return [{ accountId: a.id, orgId: a.orgId, cached: { available: a.availablePoints, pending: a.pendingPoints }, ledger }];
  });
}

/**
 * Earn rows whose shipment has moved on without them: the safety net for a
 * sync call that never happened. Returns shipment ids to re-sync.
 */
export async function findOutOfStepShipments(limit = 500): Promise<string[]> {
  const rows = await prisma.rewardTransaction.findMany({
    where: {
      type: RewardTxnType.EARN,
      shipmentId: { not: null },
      OR: [
        {
          status: RewardTxnStatus.PENDING,
          shipment: {
            OR: [
              { status: { in: [ShipmentStatus.DELIVERED, ShipmentStatus.CANCELLED] } },
              { paymentCollectionStatus: "WRITTEN_OFF" },
            ],
          },
        },
        {
          status: RewardTxnStatus.VOIDED,
          shipment: { status: { not: ShipmentStatus.CANCELLED }, paymentCollectionStatus: { not: "WRITTEN_OFF" } },
        },
      ],
    },
    select: { shipmentId: true },
    take: limit,
  });

  // Points spent on a booking that was cancelled and never refunded.
  const refunds = await prisma.rewardTransaction.findMany({
    where: {
      type: RewardTxnType.REDEEM,
      status: RewardTxnStatus.CONSUMED,
      shipment: { status: ShipmentStatus.CANCELLED },
    },
    select: { shipmentId: true },
    take: limit,
  });

  // Coupons used on a booking that was cancelled and never released.
  const coupons = await prisma.couponRedemption.findMany({
    where: { status: "APPLIED", shipment: { status: ShipmentStatus.CANCELLED } },
    select: { shipmentId: true },
    take: limit,
  });

  return [...new Set([...rows, ...refunds, ...coupons].flatMap((r) => (r.shipmentId ? [r.shipmentId] : [])))];
}

/** Orgs with a vested earn and no welcome bonus yet: the ones waiting on KYC. */
export async function findOrgsAwaitingWelcome(limit = 500): Promise<string[]> {
  const accounts = await prisma.rewardAccount.findMany({
    where: {
      transactions: {
        some: { type: RewardTxnType.EARN, status: { in: [RewardTxnStatus.AVAILABLE, RewardTxnStatus.CONSUMED, RewardTxnStatus.EXPIRED] } },
        none: { type: RewardTxnType.WELCOME_BONUS },
      },
    },
    select: { orgId: true },
    take: limit,
  });
  return accounts.map((a) => a.orgId);
}

// ---------------------------------------------------------------------------
// Manual adjustments (section 17, per-org panel)
// ---------------------------------------------------------------------------

export class PointsAdjustmentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PointsAdjustmentError";
  }
}

/**
 * An admin adding or removing points by hand. A credit is a new AVAILABLE
 * batch with the org's tier expiry. A debit spends batches soonest-expiring
 * first, exactly like a redemption, with allocations, and cannot take the
 * balance below zero. Returns the new row's id.
 */
export async function adjustPoints(params: {
  orgId: string;
  direction: "credit" | "debit";
  points: number;
  reason: string;
  actorUserId: string;
  actorName: string | null;
  now?: Date;
}): Promise<string> {
  const now = params.now ?? new Date();
  const { points } = params;
  if (!Number.isInteger(points) || points < 1) throw new PointsAdjustmentError("Enter a whole number of points.");
  const config = await getRewardsConfig();

  if (params.direction === "credit") {
    const expiryMonths = await expiryMonthsFor(params.orgId, config, now);
    const id = await prisma.$transaction(async (tx) => {
      const account = await ensureAccount(tx, params.orgId);
      const row = await tx.rewardTransaction.create({
        data: {
          accountId: account.id,
          orgId: params.orgId,
          type: RewardTxnType.ADJUSTMENT_CREDIT,
          status: RewardTxnStatus.AVAILABLE,
          points,
          remainingPoints: points,
          vestedAt: now,
          expiresAt: addMonths(now, expiryMonths),
          configVersionUsed: config.version,
          createdByUserId: params.actorUserId,
          createdByName: params.actorName,
          notes: params.reason,
        },
        select: { id: true },
      });
      await tx.rewardAccount.update({
        where: { id: account.id },
        data: { availablePoints: { increment: points }, lifetimeEarned: { increment: points } },
      });
      return row.id;
    });
    await notifyAdjustment({ orgId: params.orgId, txnId: id, points, credit: true, reason: params.reason });
    return id;
  }

  const id = await prisma.$transaction(async (tx) => {
    const account = await tx.rewardAccount.findUnique({ where: { orgId: params.orgId }, select: { id: true, availablePoints: true } });
    if (!account || account.availablePoints < points) {
      throw new PointsAdjustmentError(`There are only ${account?.availablePoints ?? 0} points available to remove.`);
    }
    const { count } = await tx.rewardAccount.updateMany({
      where: { id: account.id, availablePoints: { gte: points } },
      data: { availablePoints: { decrement: points } },
    });
    if (count === 0) throw new PointsAdjustmentError("The balance changed. Reload and try again.");

    const batches = await tx.rewardTransaction.findMany({
      where: { accountId: account.id, status: RewardTxnStatus.AVAILABLE, remainingPoints: { gt: 0 }, type: { in: BATCH_TYPES } },
      select: { id: true, remainingPoints: true, expiresAt: true, createdAt: true },
    });
    const plan = planFifo(batches, points);
    if (!plan) throw new PointsAdjustmentError("The ledger does not cover the balance. Nothing was changed; this has been reported.");
    const byId = new Map(batches.map((b) => [b.id, b]));
    for (const step of plan) {
      const batch = byId.get(step.batchId)!;
      const left = batch.remainingPoints - step.points;
      const moved = await tx.rewardTransaction.updateMany({
        where: { id: batch.id, status: RewardTxnStatus.AVAILABLE, remainingPoints: batch.remainingPoints },
        data: left === 0 ? { remainingPoints: 0, status: RewardTxnStatus.CONSUMED } : { remainingPoints: left },
      });
      if (moved.count === 0) throw new PointsAdjustmentError("The balance changed. Reload and try again.");
    }
    const row = await tx.rewardTransaction.create({
      data: {
        accountId: account.id,
        orgId: params.orgId,
        type: RewardTxnType.ADJUSTMENT_DEBIT,
        status: RewardTxnStatus.CONSUMED,
        points,
        configVersionUsed: config.version,
        createdByUserId: params.actorUserId,
        createdByName: params.actorName,
        notes: params.reason,
      },
      select: { id: true },
    });
    await tx.rewardRedemptionAllocation.createMany({
      data: plan.map((step) => ({ redeemTxnId: row.id, batchTxnId: step.batchId, points: step.points })),
    });
    return row.id;
  });
  await notifyAdjustment({ orgId: params.orgId, txnId: id, points, credit: false, reason: params.reason });
  return id;
}

// ---------------------------------------------------------------------------
// Wallet top-up bonus (section 12.4)
// ---------------------------------------------------------------------------

const TOPUP_CLAIM_PREFIX = "TOPUPMONTH:";

/**
 * A PENDING bonus for a successful top-up: a Razorpay top-up, or an admin
 * credit marked as a customer payment. Idempotent on the wallet transaction
 * (bonusKey). Never throws.
 *
 * The month's cap is counted across every org sharing this org's identity
 * (PAN, GSTIN, Aadhaar) where it has one, so opening a second account does not
 * double the allowance. An org with no ID numbers is capped on its own.
 */
export async function grantTopUpBonus(walletTransactionId: string, now: Date = new Date()): Promise<BonusOutcome | null> {
  try {
    const txn = await prisma.walletTransaction.findUnique({
      where: { id: walletTransactionId },
      select: {
        id: true,
        type: true,
        status: true,
        amount: true,
        customerPayment: true,
        wallet: { select: { orgId: true, org: { select: { id: true, clerkOrgId: true } } } },
      },
    });
    if (!txn || txn.status !== "SUCCESS") return null;
    const eligible = txn.type === "TOP_UP" || (txn.type === "MANUAL_CREDIT" && txn.customerPayment);
    if (!eligible || !rewardsTopUpBonusActiveFor(txn.wallet.org)) return null;

    const orgId = txn.wallet.orgId;
    const bonusKey = BONUS_KEY.topUp(txn.id);
    const existing = await prisma.rewardTransaction.findUnique({ where: { orgId_bonusKey: { orgId, bonusKey } }, select: { id: true } });
    if (existing) return "ALREADY";

    const config = await getRewardsConfig();
    const month = istMonth(now);
    const hashes = (await identityHashesForOrg(orgId)) ?? [];
    const sameIdentity = hashes.length
      ? await prisma.rewardIdentityClaim.findMany({
          where: { claimKey: { startsWith: `${TOPUP_CLAIM_PREFIX}${month}:` }, identityHash: { in: hashes } },
          select: { orgId: true },
        })
      : [];
    const orgIds = [...new Set([orgId, ...sameIdentity.map((c) => c.orgId)])];
    const monthStart = new Date(`${month}-01T00:00:00.000+05:30`);
    const used = await prisma.rewardTransaction.aggregate({
      where: { orgId: { in: orgIds }, type: RewardTxnType.TOPUP_BONUS, status: { not: RewardTxnStatus.VOIDED }, createdAt: { gte: monthStart } },
      _sum: { points: true },
    });

    const amount = Number(txn.amount.toString());
    const points = topUpBonusFor(amount, config.topUp, used._sum.points ?? 0);
    if (points <= 0) return null;

    const id = await prisma.$transaction(async (tx) => {
      const account = await ensureAccount(tx, orgId);
      if (hashes.length) {
        await tx.rewardIdentityClaim.createMany({
          data: hashes.map((identityHash) => ({ claimKey: `${TOPUP_CLAIM_PREFIX}${month}:${txn.id}`, identityHash, orgId })),
          skipDuplicates: true,
        });
      }
      const row = await tx.rewardTransaction.create({
        data: {
          accountId: account.id,
          orgId,
          type: RewardTxnType.TOPUP_BONUS,
          status: RewardTxnStatus.PENDING,
          points,
          bonusKey,
          configVersionUsed: config.version,
          notes: `Top-up of ${Math.round(amount).toLocaleString("en-IN")}`,
        },
        select: { id: true },
      });
      await tx.rewardAccount.update({ where: { id: account.id }, data: { pendingPoints: { increment: points } } });
      return row.id;
    });
    await notifyBonus({ orgId, txnId: id, kind: "TOPUP_PENDING", points, detail: Math.round(amount) });
    return "GRANTED";
  } catch (error) {
    if (isUniqueViolation(error)) return "ALREADY";
    Sentry.captureException(error, { level: "warning", tags: { location: "grantTopUpBonus" }, extra: { walletTransactionId } });
    return null;
  }
}

/**
 * Unlock any PENDING top-up bonus whose org has since booked at least the
 * topped-up amount (wallet debits after the top-up). Run after a booking and
 * daily. Never throws.
 */
export async function unlockTopUpBonuses(orgId?: string, now: Date = new Date()): Promise<number> {
  try {
    const pending = await prisma.rewardTransaction.findMany({
      where: { type: RewardTxnType.TOPUP_BONUS, status: RewardTxnStatus.PENDING, ...(orgId ? { orgId } : {}) },
      select: { id: true, orgId: true, accountId: true, points: true, bonusKey: true },
      take: 500,
    });
    if (pending.length === 0) return 0;
    const config = await getRewardsConfig();

    let unlocked = 0;
    for (const bonus of pending) {
      const walletTxnId = bonus.bonusKey?.slice("TOPUP:".length);
      if (!walletTxnId) continue;
      const topUp = await prisma.walletTransaction.findUnique({
        where: { id: walletTxnId },
        select: { walletId: true, amount: true, createdAt: true },
      });
      if (!topUp) continue;
      const spent = await prisma.walletTransaction.aggregate({
        where: { walletId: topUp.walletId, type: "SHIPMENT_DEBIT", status: "SUCCESS", createdAt: { gt: topUp.createdAt } },
        _sum: { amount: true },
      });
      if (Number(spent._sum.amount ?? 0) + 0.005 < Number(topUp.amount)) continue;

      const expiresAt = addMonths(now, await expiryMonthsFor(bonus.orgId, config, now));
      const moved = await prisma.$transaction(async (tx) => {
        const { count } = await tx.rewardTransaction.updateMany({
          where: { id: bonus.id, status: RewardTxnStatus.PENDING },
          data: { status: RewardTxnStatus.AVAILABLE, remainingPoints: bonus.points, vestedAt: now, expiresAt },
        });
        if (count === 0) return false;
        await tx.rewardAccount.update({
          where: { id: bonus.accountId },
          data: { pendingPoints: { decrement: bonus.points }, availablePoints: { increment: bonus.points }, lifetimeEarned: { increment: bonus.points } },
        });
        return true;
      });
      if (moved) {
        unlocked += 1;
        await notifyBonus({ orgId: bonus.orgId, txnId: bonus.id, kind: "TOPUP_UNLOCKED", points: bonus.points });
      }
    }
    return unlocked;
  } catch (error) {
    Sentry.captureException(error, { level: "warning", tags: { location: "unlockTopUpBonuses" } });
    return 0;
  }
}

/**
 * An admin took money back out of the wallet: every PENDING top-up bonus of the
 * org is voided (section 12.4, "top up, take the bonus, ask for the money
 * back"). Bonuses already unlocked stay, as with points. Never throws.
 */
export async function voidPendingTopUpBonuses(orgId: string, reason: string, now: Date = new Date()): Promise<number> {
  try {
    const pending = await prisma.rewardTransaction.findMany({
      where: { orgId, type: RewardTxnType.TOPUP_BONUS, status: RewardTxnStatus.PENDING },
      select: { id: true, accountId: true, points: true },
    });
    let voided = 0;
    for (const b of pending) {
      const ok = await prisma.$transaction(async (tx) => {
        const { count } = await tx.rewardTransaction.updateMany({
          where: { id: b.id, status: RewardTxnStatus.PENDING },
          data: { status: RewardTxnStatus.VOIDED, voidedAt: now, voidReason: reason },
        });
        if (count === 0) return false;
        await tx.rewardAccount.update({ where: { id: b.accountId }, data: { pendingPoints: { decrement: b.points } } });
        return true;
      });
      if (ok) voided += 1;
    }
    return voided;
  } catch (error) {
    Sentry.captureException(error, { level: "warning", tags: { location: "voidPendingTopUpBonuses" } });
    return 0;
  }
}

// ---------------------------------------------------------------------------
// Expiring soon (section 14)
// ---------------------------------------------------------------------------

/** Per org: available points expiring within `days`, and the first date. */
export async function findExpiringSoon(days = 30, now: Date = new Date()): Promise<{ orgId: string; points: number; firstDate: Date }[]> {
  const rows = await prisma.rewardTransaction.groupBy({
    by: ["orgId"],
    where: {
      status: RewardTxnStatus.AVAILABLE,
      type: { in: BATCH_TYPES },
      remainingPoints: { gt: 0 },
      expiresAt: { gt: now, lte: new Date(now.getTime() + days * 86_400_000) },
    },
    _sum: { remainingPoints: true },
    _min: { expiresAt: true },
  });
  return rows.flatMap((r) =>
    r._min.expiresAt && (r._sum.remainingPoints ?? 0) > 0
      ? [{ orgId: r.orgId, points: r._sum.remainingPoints ?? 0, firstDate: r._min.expiresAt }]
      : [],
  );
}
