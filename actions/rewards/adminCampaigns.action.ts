"use server";

/**
 * actions/rewards/adminCampaigns.action.ts
 *
 * Create, edit, pause and switch on campaigns (rewardsSystem.md 12.5, 17).
 * Admins only. Creating, editing and switching on need a Clerk re-verification
 * within 10 minutes (D18); pausing does not, so a campaign can be stopped
 * fast. Everything is written to RewardAudit.
 */

import * as Sentry from "@sentry/nextjs";
import { reverificationError } from "@clerk/nextjs/server";
import { revalidatePath } from "next/cache";

import { prisma } from "@/utils/db";
import { ArenaForbiddenError, getActorName, requireArenaAdmin } from "@/utils/arena-auth";
import { Prisma } from "@/generated/prisma";
import { parseCampaignForm, type CampaignDraft, type CampaignFormInput } from "@/lib/rewards/campaigns";
import { getRewardsConfig } from "@/lib/rewards/liveConfig";
import { freshlyVerified, writeRewardAudit } from "@/lib/rewards/adminGuard";

type Result = { ok: true; id: string } | { ok: false; message: string; fieldErrors?: Record<string, string> };

const PATH = "/arena-dashboard/rewards/campaigns";

function columns(d: CampaignDraft) {
  return {
    name: d.name,
    bannerText: d.bannerText,
    showBanner: d.showBanner,
    multiplier: new Prisma.Decimal(d.multiplier.toFixed(2)),
    audience: d.audience,
    prepaidOnly: d.prepaidOnly,
    tiers: d.tiers,
    startsAt: d.startsAt,
    endsAt: d.endsAt,
    maxShipmentsPerOrg: d.maxShipmentsPerOrg,
  };
}

async function parse(input: CampaignFormInput) {
  const config = await getRewardsConfig();
  return parseCampaignForm(input, config.tiers.map((t) => t.key));
}

function fail(error: unknown, fallback: string): Result {
  if (error instanceof ArenaForbiddenError) return { ok: false, message: error.message };
  Sentry.captureException(error);
  return { ok: false, message: fallback };
}

export async function createCampaignAction(input: CampaignFormInput) {
  return Sentry.withScope(async (scope) => {
    scope.setTag("action", "createCampaign");
    try {
      const admin = await requireArenaAdmin();
      if (!(await freshlyVerified())) return reverificationError("strict");
      const parsed = await parse(input);
      if (!parsed.ok) return { ok: false, message: "Check the marked fields.", fieldErrors: parsed.errors } satisfies Result;
      const actorName = await getActorName(admin.userId);
      const id = await prisma.$transaction(async (tx) => {
        const row = await tx.rewardCampaign.create({
          data: { ...columns(parsed.draft), createdByUserId: admin.userId, createdByName: actorName },
          select: { id: true },
        });
        await writeRewardAudit({ action: "CAMPAIGN_CREATED", entityType: "RewardCampaign", entityId: row.id, after: parsed.draft, actorUserId: admin.userId, actorName }, tx);
        return row.id;
      });
      revalidatePath(PATH);
      return { ok: true, id } satisfies Result;
    } catch (error) {
      return fail(error, "Could not create the campaign. Please try again.");
    }
  });
}

export async function updateCampaignAction(id: string, input: CampaignFormInput) {
  return Sentry.withScope(async (scope) => {
    scope.setTag("action", "updateCampaign");
    try {
      const admin = await requireArenaAdmin();
      if (!(await freshlyVerified())) return reverificationError("strict");
      const parsed = await parse(input);
      if (!parsed.ok) return { ok: false, message: "Check the marked fields.", fieldErrors: parsed.errors } satisfies Result;
      const before = await prisma.rewardCampaign.findUnique({ where: { id } });
      if (!before) return { ok: false, message: "This campaign no longer exists." } satisfies Result;
      const actorName = await getActorName(admin.userId);
      await prisma.$transaction(async (tx) => {
        await tx.rewardCampaign.update({
          where: { id },
          data: { ...columns(parsed.draft), updatedByUserId: admin.userId, updatedByName: actorName },
        });
        await writeRewardAudit({ action: "CAMPAIGN_UPDATED", entityType: "RewardCampaign", entityId: id, before, after: parsed.draft, actorUserId: admin.userId, actorName }, tx);
      });
      revalidatePath(PATH);
      revalidatePath(`${PATH}/${id}`);
      return { ok: true, id } satisfies Result;
    } catch (error) {
      return fail(error, "Could not save the campaign. Please try again.");
    }
  });
}

export async function setCampaignActiveAction(id: string, active: boolean) {
  return Sentry.withScope(async (scope) => {
    scope.setTag("action", "setCampaignActive");
    try {
      const admin = await requireArenaAdmin();
      // Switching on spends money; pausing must be instant.
      if (active && !(await freshlyVerified())) return reverificationError("strict");
      const actorName = await getActorName(admin.userId);
      const found = await prisma.rewardCampaign.findUnique({ where: { id }, select: { id: true } });
      if (!found) return { ok: false, message: "This campaign no longer exists." } satisfies Result;
      await prisma.$transaction(async (tx) => {
        await tx.rewardCampaign.update({ where: { id }, data: { isActive: active, updatedByUserId: admin.userId, updatedByName: actorName } });
        await writeRewardAudit({ action: active ? "CAMPAIGN_ACTIVATED" : "CAMPAIGN_PAUSED", entityType: "RewardCampaign", entityId: id, actorUserId: admin.userId, actorName }, tx);
      });
      revalidatePath(PATH);
      revalidatePath(`${PATH}/${id}`);
      return { ok: true, id } satisfies Result;
    } catch (error) {
      return fail(error, "Could not change the campaign. Please try again.");
    }
  });
}
