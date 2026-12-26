"use server";

/**
 * Admin coupon actions (rewardsSystem.md sections 9 and 17).
 *
 * Every action is Arena admin only. Creating, editing and switching a coupon
 * on also need a fresh Clerk re-verification (D18): a coupon gives money away,
 * so a walked-away laptop must not be enough. Pausing does not, because
 * stopping a coupon can only save money. Every change is written to
 * RewardAudit.
 *
 * Once any booking has used a coupon, its code, kind and effect are locked: the
 * invoices and ledger rows already issued describe it, and a live booking
 * would be refused mid-checkout if the effect moved under it. Make a new
 * coupon instead.
 */

import * as Sentry from "@sentry/nextjs";
import { auth, reverificationError } from "@clerk/nextjs/server";
import { revalidatePath } from "next/cache";
import { after } from "next/server";

import { prisma } from "@/utils/db";
import { ArenaForbiddenError, getActorName, requireArenaAdmin } from "@/utils/arena-auth";
import { Prisma, ShipmentMode, type Coupon } from "@/generated/prisma";
import { couponEffectLabel, parseCouponForm, validateCouponDraft, type CouponDraft, type CouponFormInput } from "@/lib/rewards/coupons";
import { notifyNewOffer } from "@/lib/rewards/notify";
import { rewardsEnabled } from "@/lib/rewards/flags";

type Result = { ok: true; id: string } | { ok: false; message: string; fieldErrors?: Record<string, string> };

const COUPONS_PATH = "/arena-dashboard/rewards/coupons";

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

function forbidden(error: unknown): Result | null {
  return error instanceof ArenaForbiddenError ? { ok: false, message: error.message } : null;
}

/** True when the caller verified within the last 10 minutes. */
async function freshlyVerified(): Promise<boolean> {
  const { has } = await auth();
  return has({ reverification: "strict" });
}

function snapshot(c: Coupon): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(c)) as Prisma.InputJsonValue;
}

function columns(d: CouponDraft) {
  return {
    code: d.code,
    title: d.title,
    kind: d.kind,
    type: d.type,
    percentOff: d.percentOff,
    maxDiscountRupees: d.maxDiscountRupees,
    bonusMultiplier: d.bonusMultiplier === null ? null : new Prisma.Decimal(d.bonusMultiplier.toFixed(2)),
    bonusFlatPoints: d.bonusFlatPoints,
    audience: d.audience,
    mode: d.mode === null ? null : d.mode === "DOMESTIC" ? ShipmentMode.DOMESTIC : ShipmentMode.INTERNATIONAL,
    countries: d.countries,
    minGrossTotal: d.minGrossTotal,
    newOrgsOnly: d.newOrgsOnly,
    firstBookingOnly: d.firstBookingOnly,
    validFrom: d.validFrom,
    validTo: d.validTo,
    maxRedemptions: d.maxRedemptions,
    maxPerOrg: d.maxPerOrg,
  };
}

export async function createCouponAction(input: CouponFormInput) {
  return Sentry.withScope(async (scope) => {
    scope.setTag("action", "createCoupon");
    try {
      const admin = await requireArenaAdmin();
      if (!(await freshlyVerified())) return reverificationError("strict");

      const draft = parseCouponForm(input);
      const fieldErrors = validateCouponDraft(draft);
      if (Object.keys(fieldErrors).length > 0) {
        return { ok: false, message: "Fix the highlighted fields.", fieldErrors } satisfies Result;
      }

      const actorName = await getActorName(admin.userId);
      const coupon = await prisma.$transaction(async (tx) => {
        const created = await tx.coupon.create({
          data: { ...columns(draft), createdByUserId: admin.userId, createdByName: actorName },
        });
        await tx.rewardAudit.create({
          data: {
            action: "COUPON_CREATED",
            entityType: "Coupon",
            entityId: created.id,
            after: snapshot(created),
            actorUserId: admin.userId,
            actorName,
          },
        });
        return created;
      });

      revalidatePath(COUPONS_PATH);
      return { ok: true, id: coupon.id } satisfies Result;
    } catch (error) {
      if (isUniqueViolation(error)) {
        return { ok: false, message: "That code is taken.", fieldErrors: { code: "That code is taken." } } satisfies Result;
      }
      const f = forbidden(error);
      if (f) return f;
      Sentry.captureException(error);
      return { ok: false, message: "Could not save the coupon. Please try again." } satisfies Result;
    }
  });
}

export async function updateCouponAction(id: string, input: CouponFormInput) {
  return Sentry.withScope(async (scope) => {
    scope.setTag("action", "updateCoupon");
    try {
      const admin = await requireArenaAdmin();
      if (!(await freshlyVerified())) return reverificationError("strict");

      const draft = parseCouponForm(input);
      const fieldErrors = validateCouponDraft(draft);
      if (Object.keys(fieldErrors).length > 0) {
        return { ok: false, message: "Fix the highlighted fields.", fieldErrors } satisfies Result;
      }

      const before = await prisma.coupon.findUnique({ where: { id } });
      if (!before) return { ok: false, message: "This coupon no longer exists." } satisfies Result;

      const used = await prisma.couponRedemption.findFirst({ where: { couponId: id }, select: { id: true } });
      const next = columns(draft);
      if (used) {
        const locked =
          next.code !== before.code ||
          next.kind !== before.kind ||
          next.type !== before.type ||
          next.percentOff !== before.percentOff ||
          next.maxDiscountRupees !== before.maxDiscountRupees ||
          Number(next.bonusMultiplier ?? 0) !== Number(before.bonusMultiplier ?? 0) ||
          next.bonusFlatPoints !== before.bonusFlatPoints;
        if (locked) {
          return {
            ok: false,
            message: "Bookings have used this coupon, so its code, kind and what it gives can't change. Make a new coupon instead.",
          } satisfies Result;
        }
      }

      const actorName = await getActorName(admin.userId);
      await prisma.$transaction(async (tx) => {
        const after = await tx.coupon.update({
          where: { id },
          data: { ...next, updatedByUserId: admin.userId, updatedByName: actorName },
        });
        // An org list only makes sense on an ASSIGNED coupon.
        if (after.kind !== "ASSIGNED") await tx.couponAssignment.deleteMany({ where: { couponId: id } });
        await tx.rewardAudit.create({
          data: {
            action: "COUPON_UPDATED",
            entityType: "Coupon",
            entityId: id,
            before: snapshot(before),
            after: snapshot(after),
            actorUserId: admin.userId,
            actorName,
          },
        });
      });

      revalidatePath(COUPONS_PATH);
      revalidatePath(`${COUPONS_PATH}/${id}`);
      return { ok: true, id } satisfies Result;
    } catch (error) {
      if (isUniqueViolation(error)) {
        return { ok: false, message: "That code is taken.", fieldErrors: { code: "That code is taken." } } satisfies Result;
      }
      const f = forbidden(error);
      if (f) return f;
      Sentry.captureException(error);
      return { ok: false, message: "Could not save the coupon. Please try again." } satisfies Result;
    }
  });
}

/** Pause (no re-verification) or switch back on (re-verification). */
export async function setCouponActiveAction(id: string, active: boolean) {
  return Sentry.withScope(async (scope) => {
    scope.setTag("action", "setCouponActive");
    try {
      const admin = await requireArenaAdmin();
      if (active && !(await freshlyVerified())) return reverificationError("strict");

      const actorName = await getActorName(admin.userId);
      const changed = await prisma.$transaction(async (tx) => {
        const { count } = await tx.coupon.updateMany({
          where: { id, isActive: !active },
          data: { isActive: active, updatedByUserId: admin.userId, updatedByName: actorName },
        });
        if (count === 0) return false;
        await tx.rewardAudit.create({
          data: {
            action: active ? "COUPON_ACTIVATED" : "COUPON_PAUSED",
            entityType: "Coupon",
            entityId: id,
            actorUserId: admin.userId,
            actorName,
          },
        });
        return true;
      });

      revalidatePath(COUPONS_PATH);
      revalidatePath(`${COUPONS_PATH}/${id}`);
      return changed ? ({ ok: true, id } satisfies Result) : ({ ok: false, message: "Already done. Refresh to see it." } satisfies Result);
    } catch (error) {
      const f = forbidden(error);
      if (f) return f;
      Sentry.captureException(error);
      return { ok: false, message: "Could not change the coupon. Please try again." } satisfies Result;
    }
  });
}

/** Replace an ASSIGNED coupon's org list. Adding orgs gives money away, so it re-verifies. */
export async function setCouponAssignmentsAction(id: string, orgIds: string[], options: { email?: boolean } = {}) {
  return Sentry.withScope(async (scope) => {
    scope.setTag("action", "setCouponAssignments");
    try {
      const admin = await requireArenaAdmin();
      if (!(await freshlyVerified())) return reverificationError("strict");

      const coupon = await prisma.coupon.findUnique({
        where: { id },
        select: { kind: true, title: true, type: true, percentOff: true, maxDiscountRupees: true, bonusMultiplier: true, bonusFlatPoints: true, isActive: true, validTo: true },
      });
      if (!coupon) return { ok: false, message: "This coupon no longer exists." } satisfies Result;
      if (coupon.kind !== "ASSIGNED") return { ok: false, message: "Only org-specific coupons have an org list." } satisfies Result;

      const unique = [...new Set(orgIds.map(String))].slice(0, 500);
      const existing = await prisma.org.findMany({ where: { id: { in: unique }, deletedAt: null }, select: { id: true } });
      const valid = existing.map((o) => o.id);

      const actorName = await getActorName(admin.userId);
      const added = await prisma.$transaction(async (tx) => {
        const before = await tx.couponAssignment.findMany({ where: { couponId: id }, select: { orgId: true } });
        await tx.couponAssignment.deleteMany({ where: { couponId: id, orgId: { notIn: valid } } });
        await tx.couponAssignment.createMany({
          data: valid.map((orgId) => ({ couponId: id, orgId })),
          skipDuplicates: true,
        });
        await tx.rewardAudit.create({
          data: {
            action: "COUPON_ASSIGNED",
            entityType: "Coupon",
            entityId: id,
            before: before.map((b) => b.orgId),
            after: valid,
            actorUserId: admin.userId,
            actorName,
          },
        });
        const had = new Set(before.map((b) => b.orgId));
        return valid.filter((orgId) => !had.has(orgId));
      });

      // Newly added orgs hear about the offer (section 14), in the inbox and,
      // when the admin asked, by email. Only for a live coupon: telling
      // someone about a paused or expired offer would be a dead end.
      const live = coupon.isActive && (!coupon.validTo || coupon.validTo > new Date());
      if (live && added.length > 0 && rewardsEnabled()) {
        const effect = couponEffectLabel({
          type: coupon.type,
          percentOff: coupon.percentOff,
          maxDiscountRupees: coupon.maxDiscountRupees,
          bonusMultiplier: coupon.bonusMultiplier ? Number(coupon.bonusMultiplier) : null,
          bonusFlatPoints: coupon.bonusFlatPoints,
        });
        after(async () => {
          for (const orgId of added) {
            await notifyNewOffer({ orgId, couponId: id, title: coupon.title, effect, email: options.email === true });
          }
        });
      }

      revalidatePath(`${COUPONS_PATH}/${id}`);
      return { ok: true, id } satisfies Result;
    } catch (error) {
      const f = forbidden(error);
      if (f) return f;
      Sentry.captureException(error);
      return { ok: false, message: "Could not save the org list. Please try again." } satisfies Result;
    }
  });
}

/** Orgs matching a name, for the assignment picker. */
export async function searchOrgsForCouponAction(query: string): Promise<{ id: string; name: string }[]> {
  return Sentry.withScope(async (scope) => {
    scope.setTag("action", "searchOrgsForCoupon");
    try {
      await requireArenaAdmin();
      const q = String(query ?? "").trim();
      if (q.length < 2) return [];
      const orgs = await prisma.org.findMany({
        where: {
          deletedAt: null,
          OR: [
            { name: { contains: q, mode: "insensitive" } },
            { companyName: { contains: q, mode: "insensitive" } },
            { slug: { contains: q, mode: "insensitive" } },
          ],
        },
        select: { id: true, name: true, companyName: true },
        orderBy: { name: "asc" },
        take: 10,
      });
      return orgs.map((o) => ({ id: o.id, name: o.companyName || o.name }));
    } catch (error) {
      if (!(error instanceof ArenaForbiddenError)) Sentry.captureException(error);
      return [];
    }
  });
}
