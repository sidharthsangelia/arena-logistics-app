/**
 * lib/rewards/simulate.ts
 *
 * The settings simulator (rewardsSystem.md section 17): replays the last N
 * months of real bookings, and every org's current score inputs, through a
 * draft config and the live one, side by side. Read only: nothing is written.
 *
 * What it covers: points earned on bookings, the tier each org would sit in,
 * and the cost as a share of the markup earned. What it leaves out, on
 * purpose: one-time bonuses and campaigns (they depend on dates and choices,
 * not on these numbers), and the downgrade grace (it only delays a move).
 * Tiers are placed from today's score inputs and applied to every replayed
 * booking.
 */

import "server-only";

import { prisma } from "@/utils/db";
import { ShipmentStatus } from "@/generated/prisma";
import { taxTreatmentFor } from "@/lib/invoices/tax/config";

import { computeRewardBase } from "./base";
import type { RewardsConfig } from "./config";
import { addMonths, computeEarn } from "./earn";
import { isRewardsExcludedOrg, rewardsTiersSwitchOn } from "./flags";
import { markupEarnedOf } from "./report";
import { computeScore, tierForScore } from "./score";
import { gatherScoreInputs } from "./tiers";

const MAX_SHIPMENTS = 20000;

export interface SimulationSide {
  pointsIssued: number;
  /** Points issued as a share of the markup earned on the same bookings. */
  costShareOfMarkup: number | null;
  /** Average effective rate on the reward base, percent. */
  averageRatePct: number | null;
  tiers: { name: string; orgs: number }[];
}

export interface SimulationResult {
  months: number;
  shipments: number;
  orgs: number;
  markupEarned: number;
  live: SimulationSide;
  draft: SimulationSide;
  /** True when the live side used the interim rate because tiers are switched off. */
  liveIsInterim: boolean;
  truncated: boolean;
}

function chargesOf(snapshot: unknown): { name: string; amount: number }[] {
  if (!snapshot || typeof snapshot !== "object") return [];
  const list = Array.isArray(snapshot) ? snapshot : (snapshot as { charges?: unknown }).charges;
  if (!Array.isArray(list)) return [];
  return list.flatMap((c) => {
    if (!c || typeof c !== "object") return [];
    const r = c as Record<string, unknown>;
    return [{ name: typeof r.name === "string" ? r.name : "", amount: Number(r.amount) }];
  });
}

export async function simulateConfig(params: {
  draft: RewardsConfig;
  live: RewardsConfig;
  months: number;
  now?: Date;
}): Promise<SimulationResult> {
  const now = params.now ?? new Date();
  const months = Math.min(12, Math.max(1, Math.round(params.months)));
  const liveIsInterim = !rewardsTiersSwitchOn();

  const [inputs, orgs, shipments] = await Promise.all([
    gatherScoreInputs(now),
    prisma.org.findMany({ where: { deletedAt: null }, select: { id: true, clerkOrgId: true } }),
    prisma.shipment.findMany({
      where: {
        createdAt: { gte: addMonths(now, -months) },
        status: { notIn: [ShipmentStatus.DRAFT, ShipmentStatus.PENDING_PAYMENT, ShipmentStatus.CANCELLED] },
      },
      select: {
        orgId: true,
        mode: true,
        quotedTotal: true,
        chargesSnapshot: true,
        firstMileCharge: true,
        pickupIncluded: true,
        paymentDeferred: true,
        rewardBaseAmount: true,
        markupPercentApplied: true,
        couponDiscount: true,
        pointsRedeemed: true,
      },
      orderBy: { createdAt: "desc" },
      take: MAX_SHIPMENTS + 1,
    }),
  ]);

  const truncated = shipments.length > MAX_SHIPMENTS;
  const excluded = new Set(orgs.filter((o) => isRewardsExcludedOrg(o)).map((o) => o.id));

  // Each org's tier under each config.
  const tierOf = { live: new Map<string, RewardsConfig["tiers"][number]>(), draft: new Map<string, RewardsConfig["tiers"][number]>() };
  const tierCounts = { live: new Map<string, number>(), draft: new Map<string, number>() };
  for (const [orgId, input] of inputs) {
    if (excluded.has(orgId)) continue;
    for (const side of ["live", "draft"] as const) {
      const cfg = side === "live" ? params.live : params.draft;
      const tier = tierForScore(computeScore(input, cfg.score).score, cfg.tiers);
      tierOf[side].set(orgId, tier);
      tierCounts[side].set(tier.key, (tierCounts[side].get(tier.key) ?? 0) + 1);
    }
  }

  const totals = { live: 0, draft: 0, base: 0, markup: 0 };
  const orgSet = new Set<string>();
  let counted = 0;
  for (const s of shipments.slice(0, MAX_SHIPMENTS)) {
    if (excluded.has(s.orgId)) continue;
    counted += 1;
    orgSet.add(s.orgId);
    const gst = taxTreatmentFor(s.mode).ratePercent;
    const firstMile = s.pickupIncluded ? Number(s.firstMileCharge ?? 0) : 0;
    const serviceTotal = Number(s.quotedTotal ?? 0);
    const base =
      s.rewardBaseAmount != null
        ? Number(s.rewardBaseAmount)
        : computeRewardBase({
            serviceTotal,
            charges: chargesOf(s.chargesSnapshot),
            firstMileCharge: firstMile,
            gstRatePercent: gst,
            discountTotal: Number(s.couponDiscount ?? 0) + (s.pointsRedeemed ?? 0),
          }).amount;
    totals.base += base;
    totals.markup += markupEarnedOf(serviceTotal + firstMile, Number(s.markupPercentApplied ?? 0), gst);

    const liveRate = liveIsInterim
      ? params.live.interimEarnPct
      : (tierOf.live.get(s.orgId) ?? params.live.tiers[0]).earnPct;
    const draftRate = (tierOf.draft.get(s.orgId) ?? params.draft.tiers[0]).earnPct;
    totals.live += computeEarn({ rewardBase: base, tierRatePct: liveRate, payAtHub: s.paymentDeferred, config: params.live }).points;
    totals.draft += computeEarn({ rewardBase: base, tierRatePct: draftRate, payAtHub: s.paymentDeferred, config: params.draft }).points;
  }

  const side = (key: "live" | "draft", cfg: RewardsConfig, interim: boolean): SimulationSide => ({
    pointsIssued: totals[key],
    costShareOfMarkup: totals.markup > 0 ? totals[key] / totals.markup : null,
    averageRatePct: totals.base > 0 ? (totals[key] / totals.base) * 100 : null,
    tiers: interim
      ? [{ name: "Everyone, interim rate", orgs: tierOf.live.size }]
      : cfg.tiers.map((t) => ({ name: t.name, orgs: tierCounts[key].get(t.key) ?? 0 })),
  });

  return {
    months,
    shipments: counted,
    orgs: orgSet.size,
    markupEarned: Math.round(totals.markup),
    live: side("live", params.live, liveIsInterim),
    draft: side("draft", params.draft, false),
    liveIsInterim,
    truncated,
  };
}
