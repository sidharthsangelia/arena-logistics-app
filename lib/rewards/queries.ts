/**
 * lib/rewards/queries.ts
 *
 * The read model behind the Rewards tab and the admin account panel. Server
 * only; returns plain JSON so it crosses into client components as is.
 *
 * Shared types live in ./types.ts so client components can import them without
 * pulling this file (and Prisma) into the browser.
 */

import "server-only";

import { prisma } from "@/utils/db";
import { RewardTxnStatus, RewardTxnType, ShipmentStatus } from "@/generated/prisma";

import { BONUS_KEY, type RewardsConfig } from "./config";
import { effectiveEarnPct, nextMilestone, pendingReason } from "./earn";
import { BATCH_TYPES, identityHashesForOrg } from "./ledger";
import type { RewardsSummary, RewardsTierCard } from "./types";
import { listOffersForOrg } from "./couponLedger";
import { campaignForOrg } from "./campaignLedger";
import { lastDayOf } from "./campaigns";
import { getRewardsConfig } from "./liveConfig";
import { istMonth, progressPhrase, progressToNext, runDateAfter, tierByKey, tierHints, type ScoreFactor } from "./score";
import { earnTierFor } from "./tiers";
import { rewardsCouponsSwitchOn, rewardsRedemptionSwitchOn, rewardsTiersSwitchOn } from "./switch";

const CELEBRATE_DAYS = 14;

function longDate(isoDay: string): string {
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "long", timeZone: "Asia/Kolkata" }).format(
    new Date(`${isoDay}T12:00:00+05:30`),
  );
}

/** The tier card, from the account and its latest snapshot. Null while tiers are off. */
export async function tierCard(orgId: string, config: RewardsConfig, payAtHub: boolean, now: Date): Promise<RewardsTierCard | null> {
  if (!rewardsTiersSwitchOn()) return null;
  const [earn, account, snapshot] = await Promise.all([
    earnTierFor(orgId, config, now),
    prisma.rewardAccount.findUnique({ where: { orgId }, select: { currentTier: true, downgradeStrikes: true, lastScore: true } }),
    prisma.loyaltyScoreSnapshot.findFirst({ where: { orgId }, orderBy: { periodMonth: "desc" }, select: { factors: true } }),
  ]);
  const tier = tierByKey(earn.key, config.tiers) ?? config.tiers[0];
  const score = account?.lastScore ?? null;
  const step = score != null ? progressToNext(score, tier, config.tiers) : null;
  const factors = ((snapshot?.factors as { factors?: ScoreFactor[] } | null)?.factors ?? []) as ScoreFactor[];
  const nextTier = config.tiers[config.tiers.findIndex((t) => t.key === tier.key) + 1] ?? null;

  let downgradeWarning: string | null = null;
  if (!earn.pinned && account && account.downgradeStrikes > 0) {
    const left = Math.max(1, config.score.downgradeGraceMonths - account.downgradeStrikes);
    downgradeWarning = `Ship with us before ${longDate(runDateAfter(istMonth(now), left))} to keep ${tier.name}.`;
  }

  return {
    name: tier.name,
    earnPct: effectiveEarnPct(payAtHub, config, tier.earnPct),
    expiryMonths: tier.expiryMonths,
    pinned: earn.pinned,
    scored: score != null,
    next: nextTier ? { name: nextTier.name, earnPct: effectiveEarnPct(payAtHub, config, nextTier.earnPct) } : null,
    progress: step ? step.fraction : null,
    progressPhrase: step ? progressPhrase(step.fraction, step.next.name) : null,
    hints: score != null ? tierHints(factors) : [],
    downgradeWarning,
    graceMonths: config.score.downgradeGraceMonths,
    ladder: config.tiers.map((t) => ({ name: t.name, earnPct: effectiveEarnPct(payAtHub, config, t.earnPct), expiryMonths: t.expiryMonths })),
  };
}

const EXPIRING_WINDOW_DAYS = 30;

export async function getRewardsSummary(org: {
  id: string;
  skipPayment: boolean;
  isBusinessAssociate: boolean;
}): Promise<RewardsSummary> {
  const now = new Date();
  const soon = new Date(now.getTime() + EXPIRING_WINDOW_DAYS * 86_400_000);
  const config = await getRewardsConfig();
  const tier = await earnTierFor(org.id, config, now);
  const celebrateSince = new Date(now.getTime() - CELEBRATE_DAYS * 86_400_000);

  const [tierInfo, campaign, celebrateTxn, celebrateTier] = await Promise.all([
    tierCard(org.id, config, org.skipPayment, now),
    campaignForOrg(org.id, { isBusinessAssociate: org.isBusinessAssociate, payAtHub: org.skipPayment, tierKey: tier.key, now }),
    prisma.rewardTransaction.findFirst({
      where: {
        orgId: org.id,
        type: { in: [RewardTxnType.WELCOME_BONUS, RewardTxnType.MILESTONE_BONUS, RewardTxnType.ANNIVERSARY_BONUS] },
        createdAt: { gte: celebrateSince },
      },
      orderBy: { createdAt: "desc" },
      select: { id: true, type: true, points: true, createdAt: true },
    }),
    rewardsTiersSwitchOn()
      ? prisma.loyaltyScoreSnapshot.findFirst({
          where: { orgId: org.id, action: "UP", createdAt: { gte: celebrateSince } },
          orderBy: { createdAt: "desc" },
          select: { id: true, tier: true, createdAt: true },
        })
      : null,
  ]);

  const [account, pending, expiring, delivered, welcome, vestedEarn, recent, offers] = await Promise.all([
    prisma.rewardAccount.findUnique({
      where: { orgId: org.id },
      select: { availablePoints: true, pendingPoints: true, lifetimeEarned: true, lifetimeExpired: true },
    }),
    prisma.rewardTransaction.findMany({
      where: { orgId: org.id, type: RewardTxnType.EARN, status: RewardTxnStatus.PENDING },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: {
        id: true,
        points: true,
        shipment: {
          select: { id: true, shipmentNumber: true, status: true, paymentDeferred: true, paymentCollectionStatus: true },
        },
      },
    }),
    prisma.rewardTransaction.aggregate({
      where: {
        orgId: org.id,
        status: RewardTxnStatus.AVAILABLE,
        type: { in: BATCH_TYPES },
        remainingPoints: { gt: 0 },
        expiresAt: { lte: soon },
      },
      _sum: { remainingPoints: true },
      _min: { expiresAt: true },
    }),
    prisma.shipment.count({ where: { orgId: org.id, status: ShipmentStatus.DELIVERED } }),
    prisma.rewardTransaction.findUnique({
      where: { orgId_bonusKey: { orgId: org.id, bonusKey: BONUS_KEY.welcome } },
      select: { id: true },
    }),
    prisma.rewardTransaction.findFirst({
      where: {
        orgId: org.id,
        type: RewardTxnType.EARN,
        status: { in: [RewardTxnStatus.AVAILABLE, RewardTxnStatus.CONSUMED, RewardTxnStatus.EXPIRED] },
      },
      select: { id: true },
    }),
    prisma.rewardTransaction.findMany({
      where: { orgId: org.id },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: {
        id: true,
        type: true,
        status: true,
        points: true,
        notes: true,
        createdAt: true,
        expiresAt: true,
        createdByName: true,
        couponBonusPoints: true,
        campaignBonusPoints: true,
        shipment: { select: { id: true, shipmentNumber: true } },
      },
    }),
    rewardsCouponsSwitchOn() ? listOffersForOrg(org, now) : Promise.resolve(null),
  ]);

  // Welcome: granted, waiting on KYC numbers, or not reached yet.
  let welcomeState: RewardsSummary["welcome"]["state"] = welcome ? "GRANTED" : "NOT_YET";
  if (!welcome && vestedEarn) {
    const hashes = await identityHashesForOrg(org.id);
    welcomeState = hashes !== null && hashes.length === 0 ? "NEEDS_KYC" : "PROCESSING";
  }

  const next = nextMilestone(delivered, config.milestones);

  // The newest of a bonus and a tier up gets the confetti.
  const celebrations = [
    celebrateTxn && {
      id: celebrateTxn.id,
      at: celebrateTxn.createdAt,
      title:
        celebrateTxn.type === RewardTxnType.WELCOME_BONUS
          ? `Welcome bonus: ₹${celebrateTxn.points} in points`
          : celebrateTxn.type === RewardTxnType.ANNIVERSARY_BONUS
            ? `Anniversary bonus: ₹${celebrateTxn.points} in points`
            : `Milestone reached: ₹${celebrateTxn.points} in points`,
    },
    celebrateTier && {
      id: celebrateTier.id,
      at: celebrateTier.createdAt,
      title: `You are now ${tierByKey(celebrateTier.tier, config.tiers)?.name ?? "in a new tier"}`,
    },
  ]
    .filter((c): c is { id: string; at: Date; title: string } => !!c)
    .sort((a, b) => b.at.getTime() - a.at.getTime());
  const expiringPoints = expiring._sum.remainingPoints ?? 0;

  return {
    available: account?.availablePoints ?? 0,
    pending: account?.pendingPoints ?? 0,
    lifetimeEarned: account?.lifetimeEarned ?? 0,
    lifetimeExpired: account?.lifetimeExpired ?? 0,
    earnPct: effectiveEarnPct(org.skipPayment, config, tier.ratePct),
    payAtHub: org.skipPayment,
    expiryMonths: tier.expiryMonths,
    canRedeem: rewardsRedemptionSwitchOn(),
    tier: tierInfo,
    campaign: campaign
      ? {
          name: campaign.name,
          bannerText: campaign.showBanner ? campaign.bannerText : null,
          multiplier: campaign.multiplier,
          lastDay: lastDayOf(campaign.endsAt),
        }
      : null,
    celebrate: celebrations[0] ? { id: celebrations[0].id, title: celebrations[0].title } : null,
    rules: {
      milestones: config.milestones,
      welcomeBonus: config.welcomeBonus,
      anniversaryBonus: config.anniversaryBonus,
      maxPointsPerShipment: config.maxPointsPerShipment,
      payAtHubMultiplier: config.payAtHubMultiplier,
      redeem: {
        domestic: config.redeem.domestic,
        international: config.redeem.international,
        minPoints: config.redeem.minPoints,
      },
    },
    offers,
    pendingItems: pending.flatMap((row) =>
      row.shipment
        ? [
            {
              id: row.id,
              points: row.points,
              shipmentId: row.shipment.id,
              shipmentNumber: row.shipment.shipmentNumber,
              reason: pendingReason(row.shipment),
            },
          ]
        : [],
    ),
    expiringSoon:
      expiringPoints > 0 && expiring._min.expiresAt
        ? { points: expiringPoints, firstDate: expiring._min.expiresAt.toISOString() }
        : null,
    milestones: {
      delivered,
      next: next ? { threshold: next.threshold, points: next.points } : null,
      previousThreshold:
        [...config.milestones].reverse().find((m) => m.threshold <= delivered)?.threshold ?? 0,
    },
    welcome: { state: welcomeState, points: config.welcomeBonus },
    recent: recent.map((row) => ({
      id: row.id,
      type: row.type,
      status: row.status,
      points: row.points,
      notes: row.notes,
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt?.toISOString() ?? null,
      shipmentId: row.shipment?.id ?? null,
      shipmentNumber: row.shipment?.shipmentNumber ?? null,
      byName: row.createdByName ?? null,
      couponBonus: row.couponBonusPoints ?? null,
      campaignBonus: row.campaignBonusPoints ?? null,
    })),
  };
}

/** Just the two balances, for the header chip. One indexed read. */
export async function readRewardsPoints(orgId: string): Promise<{ available: number; pending: number }> {
  const account = await prisma.rewardAccount.findUnique({ where: { orgId }, select: { availablePoints: true, pendingPoints: true } });
  return { available: account?.availablePoints ?? 0, pending: account?.pendingPoints ?? 0 };
}

/** The dashboard's compact card (section 18.3): balance, tier, next milestone, live campaign. */
export interface RewardsCompact {
  available: number;
  pending: number;
  tierName: string | null;
  next: { threshold: number; points: number; delivered: number } | null;
  campaign: { name: string; bannerText: string | null; multiplier: number; lastDay: string } | null;
}

export async function getRewardsCompact(org: { id: string; skipPayment: boolean; isBusinessAssociate: boolean }): Promise<RewardsCompact> {
  const now = new Date();
  const config = await getRewardsConfig();
  const tier = await earnTierFor(org.id, config, now);
  const [account, delivered, campaign] = await Promise.all([
    prisma.rewardAccount.findUnique({ where: { orgId: org.id }, select: { availablePoints: true, pendingPoints: true } }),
    prisma.shipment.count({ where: { orgId: org.id, status: ShipmentStatus.DELIVERED } }),
    campaignForOrg(org.id, { isBusinessAssociate: org.isBusinessAssociate, payAtHub: org.skipPayment, tierKey: tier.key, now }),
  ]);
  const next = nextMilestone(delivered, config.milestones);
  return {
    available: account?.availablePoints ?? 0,
    pending: account?.pendingPoints ?? 0,
    tierName: rewardsTiersSwitchOn() ? tier.name : null,
    next: next ? { threshold: next.threshold, points: next.points, delivered } : null,
    campaign: campaign
      ? { name: campaign.name, bannerText: campaign.showBanner ? campaign.bannerText : null, multiplier: campaign.multiplier, lastDay: lastDayOf(campaign.endsAt) }
      : null,
  };
}
