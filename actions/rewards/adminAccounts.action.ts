"use server";

/**
 * actions/rewards/adminAccounts.action.ts
 *
 * Per-account rewards actions on the account page (rewardsSystem.md 17):
 * adjust points by hand, and pin or release a tier. Admins only, and every
 * one needs a Clerk re-verification within 10 minutes (D18). All of it is
 * written to RewardAudit.
 */

import * as Sentry from "@sentry/nextjs";
import { reverificationError } from "@clerk/nextjs/server";
import { revalidatePath } from "next/cache";

import { prisma } from "@/utils/db";
import { ArenaForbiddenError, getActorName, requireArenaAdmin } from "@/utils/arena-auth";
import { adjustPoints, PointsAdjustmentError } from "@/lib/rewards/ledger";
import { getRewardsConfig } from "@/lib/rewards/liveConfig";
import { freshlyVerified, writeRewardAudit } from "@/lib/rewards/adminGuard";

type Result = { ok: true } | { ok: false; message: string };

const accountPath = (orgId: string) => `/arena-dashboard/accounts/${orgId}`;

function fail(error: unknown, fallback: string): Result {
  if (error instanceof ArenaForbiddenError || error instanceof PointsAdjustmentError) return { ok: false, message: error.message };
  Sentry.captureException(error);
  return { ok: false, message: fallback };
}

export async function adjustOrgPointsAction(input: { orgId: string; direction: "credit" | "debit"; points: number; reason: string }) {
  return Sentry.withScope(async (scope) => {
    scope.setTag("action", "adjustOrgPoints");
    try {
      const admin = await requireArenaAdmin();
      if (!(await freshlyVerified())) return reverificationError("strict");
      const points = Number(input.points);
      const reason = String(input.reason ?? "").trim();
      if (!Number.isInteger(points) || points < 1 || points > 100000) return { ok: false, message: "Enter a whole number of points, 1 to 1,00,000." } satisfies Result;
      if (reason.length < 5 || reason.length > 200) return { ok: false, message: "Say why, in 5 to 200 characters. The customer sees it." } satisfies Result;
      if (input.direction !== "credit" && input.direction !== "debit") return { ok: false, message: "Choose add or remove." } satisfies Result;
      const org = await prisma.org.findUnique({ where: { id: input.orgId }, select: { id: true, deletedAt: true } });
      if (!org || org.deletedAt) return { ok: false, message: "That account no longer exists." } satisfies Result;

      const actorName = await getActorName(admin.userId);
      const txnId = await adjustPoints({ orgId: org.id, direction: input.direction, points, reason, actorUserId: admin.userId, actorName });
      await writeRewardAudit({
        action: input.direction === "credit" ? "POINTS_ADDED" : "POINTS_REMOVED",
        entityType: "Org",
        entityId: org.id,
        after: { points, reason, txnId },
        actorUserId: admin.userId,
        actorName,
      });
      revalidatePath(accountPath(org.id));
      return { ok: true } satisfies Result;
    } catch (error) {
      return fail(error, "Could not adjust the points. Please try again.");
    }
  });
}

export async function pinOrgTierAction(input: { orgId: string; tier: string; reason: string; until: string }) {
  return Sentry.withScope(async (scope) => {
    scope.setTag("action", "pinOrgTier");
    try {
      const admin = await requireArenaAdmin();
      if (!(await freshlyVerified())) return reverificationError("strict");
      const config = await getRewardsConfig();
      if (!config.tiers.some((t) => t.key === input.tier)) return { ok: false, message: "Pick a tier." } satisfies Result;
      const reason = String(input.reason ?? "").trim();
      if (reason.length < 5 || reason.length > 200) return { ok: false, message: "Say why, in 5 to 200 characters." } satisfies Result;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.until)) return { ok: false, message: "Pick an end date." } satisfies Result;
      // To the end of the chosen IST day.
      const expiresAt = new Date(new Date(`${input.until}T00:00:00.000+05:30`).getTime() + 86_400_000);
      const now = Date.now();
      if (expiresAt.getTime() <= now) return { ok: false, message: "The end date must be in the future." } satisfies Result;
      if (expiresAt.getTime() > now + 366 * 86_400_000) return { ok: false, message: "At most a year ahead. Pin again later if needed." } satisfies Result;

      const actorName = await getActorName(admin.userId);
      await prisma.$transaction(async (tx) => {
        // One active pin at a time: a new one replaces the old.
        await tx.rewardTierPin.updateMany({
          where: { orgId: input.orgId, removedAt: null },
          data: { removedAt: new Date(), removedByUserId: admin.userId, removedByName: actorName },
        });
        const pin = await tx.rewardTierPin.create({
          data: { orgId: input.orgId, tier: input.tier, reason, expiresAt, createdByUserId: admin.userId, createdByName: actorName },
          select: { id: true },
        });
        await writeRewardAudit({ action: "TIER_PINNED", entityType: "Org", entityId: input.orgId, after: { pinId: pin.id, tier: input.tier, reason, expiresAt }, actorUserId: admin.userId, actorName }, tx);
      });
      revalidatePath(accountPath(input.orgId));
      return { ok: true } satisfies Result;
    } catch (error) {
      return fail(error, "Could not pin the tier. Please try again.");
    }
  });
}

export async function removeOrgTierPinAction(orgId: string) {
  return Sentry.withScope(async (scope) => {
    scope.setTag("action", "removeOrgTierPin");
    try {
      const admin = await requireArenaAdmin();
      if (!(await freshlyVerified())) return reverificationError("strict");
      const actorName = await getActorName(admin.userId);
      await prisma.$transaction(async (tx) => {
        const { count } = await tx.rewardTierPin.updateMany({
          where: { orgId, removedAt: null },
          data: { removedAt: new Date(), removedByUserId: admin.userId, removedByName: actorName },
        });
        if (count > 0) await writeRewardAudit({ action: "TIER_PIN_REMOVED", entityType: "Org", entityId: orgId, actorUserId: admin.userId, actorName }, tx);
      });
      revalidatePath(accountPath(orgId));
      return { ok: true } satisfies Result;
    } catch (error) {
      return fail(error, "Could not release the tier. Please try again.");
    }
  });
}
