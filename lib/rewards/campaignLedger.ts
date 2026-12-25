/**
 * lib/rewards/campaignLedger.ts
 *
 * Campaigns, the database side (rewardsSystem.md section 12.5). Server only.
 * The matching rules are pure, in ./campaigns.ts.
 *
 * The per-org shipment cap is counted from EARN rows that carry the campaign
 * and were not voided. It is a soft cap: two bookings by one org in the same
 * second could both take the last place. That costs a few points at most, so
 * it is not worth a lock on every booking.
 */

import "server-only";

import * as Sentry from "@sentry/nextjs";

import { prisma } from "@/utils/db";
import { RewardTxnStatus, RewardTxnType } from "@/generated/prisma";

import { bestCampaign, type CampaignFacts, type CampaignOffer } from "./campaigns";

type CampaignRow = {
  id: string;
  name: string;
  bannerText: string | null;
  showBanner: boolean;
  multiplier: { toString(): string };
  audience: CampaignOffer["audience"];
  prepaidOnly: boolean;
  tiers: string[];
  startsAt: Date;
  endsAt: Date;
  maxShipmentsPerOrg: number | null;
};

export function toCampaignOffer(c: CampaignRow): CampaignOffer {
  return {
    id: c.id,
    name: c.name,
    bannerText: c.bannerText,
    showBanner: c.showBanner,
    multiplier: Number(c.multiplier.toString()),
    audience: c.audience,
    prepaidOnly: c.prepaidOnly,
    tiers: c.tiers,
    startsAt: c.startsAt.toISOString(),
    endsAt: c.endsAt.toISOString(),
    maxShipmentsPerOrg: c.maxShipmentsPerOrg,
  };
}

const CAMPAIGN_SELECT = {
  id: true,
  name: true,
  bannerText: true,
  showBanner: true,
  multiplier: true,
  audience: true,
  prepaidOnly: true,
  tiers: true,
  startsAt: true,
  endsAt: true,
  maxShipmentsPerOrg: true,
} as const;

/** Switched on and inside their dates. */
export async function listLiveCampaigns(now: Date = new Date()): Promise<CampaignOffer[]> {
  const rows = await prisma.rewardCampaign.findMany({
    where: { isActive: true, startsAt: { lte: now }, endsAt: { gt: now } },
    select: CAMPAIGN_SELECT,
  });
  return rows.map(toCampaignOffer);
}

/**
 * The campaign that boosts this org's next booking, with the per-org cap
 * counted. Never throws: a fault means no boost, not a failed booking.
 */
export async function campaignForOrg(orgId: string, facts: CampaignFacts): Promise<CampaignOffer | null> {
  try {
    const live = await listLiveCampaigns(facts.now);
    // Best first, falling back to the next one when the best is used up.
    const ordered = live.filter((c) => bestCampaign([c], facts).campaign).sort((a, b) => b.multiplier - a.multiplier);
    if (ordered.length > 1) {
      Sentry.addBreadcrumb({
        level: "info",
        category: "rewards",
        message: "Overlapping campaigns; the highest multiplier wins",
        data: { campaigns: ordered.map((c) => c.id) },
      });
    }
    for (const c of ordered) {
      if (c.maxShipmentsPerOrg == null) return c;
      const used = await prisma.rewardTransaction.count({
        where: { orgId, campaignId: c.id, type: RewardTxnType.EARN, status: { not: RewardTxnStatus.VOIDED } },
      });
      if (used < c.maxShipmentsPerOrg) return c;
    }
    return null;
  } catch (error) {
    Sentry.captureException(error, { level: "warning", tags: { location: "campaignForOrg" } });
    return null;
  }
}
