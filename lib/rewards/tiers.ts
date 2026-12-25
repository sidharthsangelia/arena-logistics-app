/**
 * lib/rewards/tiers.ts
 *
 * Loyalty score and tiers, the database side (rewardsSystem.md section 5).
 * Server only. The rules themselves are pure, in ./score.ts.
 *
 *   gatherScoreInputs   What every org did: one pass of a few grouped reads,
 *                       shared by the monthly run and the simulator.
 *   runMonthlyScores    The 1st of each month (IST): score, apply the tier
 *                       rules with the downgrade grace, write a snapshot per
 *                       org, notify on a change.
 *   earnTierFor         The tier a booking earns in, and the expiry a batch
 *                       gets when it vests. While REWARDS_TIERS_ENABLED is off
 *                       this is the interim rate for everyone.
 */

import "server-only";

import * as Sentry from "@sentry/nextjs";

import { prisma } from "@/utils/db";
import { Prisma, ShipmentStatus } from "@/generated/prisma";

import { INTERIM_TIER, type RewardsConfig, type TierDef } from "./config";
import { addMonths } from "./earn";
import { isRewardsExcludedOrg, rewardsTiersSwitchOn } from "./flags";
import { notifyDowngradePending, notifyTierChange } from "./notify";
import {
  applyTierRules,
  computeScore,
  effectiveTier,
  istMonth,
  runDateAfter,
  tierByKey,
  type ScoreInputs,
} from "./score";

type Tx = Prisma.TransactionClient;

// ---------------------------------------------------------------------------
// The tier a booking earns in
// ---------------------------------------------------------------------------

export interface EarnTier {
  /** Stored as tierAtEarn. "INTERIM" while tiers are off. */
  key: string;
  name: string;
  ratePct: number;
  expiryMonths: number;
  pinned: boolean;
}

export async function activePinFor(orgId: string, now: Date, db: Tx | typeof prisma = prisma) {
  return db.rewardTierPin.findFirst({
    where: { orgId, removedAt: null, expiresAt: { gt: now } },
    orderBy: { createdAt: "desc" },
    select: { id: true, tier: true, reason: true, expiresAt: true, createdByName: true },
  });
}

export async function earnTierFor(orgId: string, config: RewardsConfig, now: Date = new Date(), db: Tx | typeof prisma = prisma): Promise<EarnTier> {
  if (!rewardsTiersSwitchOn()) {
    return { key: INTERIM_TIER, name: "Standard", ratePct: config.interimEarnPct, expiryMonths: config.expiryMonths, pinned: false };
  }
  const [account, pin] = await Promise.all([
    db.rewardAccount.findUnique({ where: { orgId }, select: { currentTier: true } }),
    activePinFor(orgId, now, db),
  ]);
  const pinnedTier = pin ? tierByKey(pin.tier, config.tiers) : null;
  const tier = effectiveTier({ config, currentTier: account?.currentTier ?? null, pinnedTier: pinnedTier?.key ?? null });
  return { key: tier.key, name: tier.name, ratePct: tier.earnPct, expiryMonths: tier.expiryMonths, pinned: !!pinnedTier };
}

/** How long a batch vesting now stays spendable: the org's tier at vesting (section 5.2), frozen on the batch. */
export async function expiryMonthsFor(orgId: string, config: RewardsConfig, now: Date = new Date()): Promise<number> {
  return (await earnTierFor(orgId, config, now)).expiryMonths;
}

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

const NOT_A_BOOKING: ShipmentStatus[] = [ShipmentStatus.DRAFT, ShipmentStatus.PENDING_PAYMENT];

function emptyInputs(): ScoreInputs {
  return {
    netSpend: 0,
    deliveredCount: 0,
    monthsSinceFirstDelivery: 0,
    activeMonthsOfLast6: 0,
    bookings: 0,
    cancelled: 0,
    kycComplete: false,
    held: 0,
  };
}

/** Whole calendar months from a to b. */
function monthsBetween(a: Date, b: Date): number {
  const m = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
  return Math.max(0, b.getUTCDate() < a.getUTCDate() ? m - 1 : m);
}

/**
 * Every org's score inputs as of `now`, over the trailing 12 months of
 * platform bookings (manual invoices never count, D17). Orgs with no booking
 * in the window and no reward account are left out: they have nothing to
 * score.
 */
export async function gatherScoreInputs(now: Date = new Date()): Promise<Map<string, ScoreInputs>> {
  const since12 = addMonths(now, -12);
  // The 6 whole IST months before this one.
  const thisMonth = istMonth(now);
  const last6 = Array.from({ length: 6 }, (_, i) => runDateAfter(thisMonth, -(i + 1)).slice(0, 7));
  const since6 = new Date(`${last6[5]}-01T00:00:00.000+05:30`);

  const [delivered, firstDeliveries, bookings, held, recentBookings, kycDocs, waivers, accounts] = await Promise.all([
    prisma.shipmentStatusEvent.findMany({
      where: { toStatus: ShipmentStatus.DELIVERED, createdAt: { gte: since12 }, shipment: { status: ShipmentStatus.DELIVERED } },
      distinct: ["shipmentId"],
      select: { shipmentId: true, shipment: { select: { orgId: true, netPayable: true, quotedTotal: true } } },
    }),
    prisma.$queryRaw<{ orgId: string; first: Date }[]>`
      SELECT s."orgId" AS "orgId", MIN(e."createdAt") AS "first"
      FROM "ShipmentStatusEvent" e JOIN "Shipment" s ON s.id = e."shipmentId"
      WHERE e."toStatus" = 'DELIVERED'
      GROUP BY s."orgId"`,
    prisma.shipment.groupBy({
      by: ["orgId", "status"],
      where: { createdAt: { gte: since12 }, status: { notIn: NOT_A_BOOKING } },
      _count: { _all: true },
    }),
    prisma.$queryRaw<{ orgId: string; n: bigint }[]>`
      SELECT s."orgId" AS "orgId", COUNT(DISTINCT e."shipmentId") AS "n"
      FROM "ShipmentStatusEvent" e JOIN "Shipment" s ON s.id = e."shipmentId"
      WHERE e."toStatus" = 'ON_HOLD' AND e."createdAt" >= ${since12}
      GROUP BY s."orgId"`,
    prisma.shipment.findMany({
      where: { createdAt: { gte: since6 }, status: { notIn: [...NOT_A_BOOKING, ShipmentStatus.CANCELLED] } },
      select: { orgId: true, createdAt: true },
    }),
    prisma.kycDocument.groupBy({ by: ["orgId"], where: { orgId: { not: null }, verifiedAt: { not: null } }, _count: { _all: true } }),
    prisma.kycWaiver.findMany({
      where: { orgId: { not: null }, revokedAt: null, expiresAt: { gt: now } },
      select: { orgId: true },
    }),
    prisma.rewardAccount.findMany({ select: { orgId: true } }),
  ]);

  const out = new Map<string, ScoreInputs>();
  const get = (orgId: string) => {
    let v = out.get(orgId);
    if (!v) out.set(orgId, (v = emptyInputs()));
    return v;
  };

  for (const a of accounts) get(a.orgId);
  for (const b of bookings) {
    const v = get(b.orgId);
    v.bookings += b._count._all;
    if (b.status === ShipmentStatus.CANCELLED) v.cancelled += b._count._all;
  }
  for (const d of delivered) {
    const v = get(d.shipment.orgId);
    v.deliveredCount += 1;
    const amount = Number((d.shipment.netPayable ?? d.shipment.quotedTotal ?? 0).toString());
    if (Number.isFinite(amount)) v.netSpend += amount;
  }

  const lastSix = new Set(last6);
  const months = new Map<string, Set<string>>();
  for (const s of recentBookings) {
    const m = istMonth(s.createdAt);
    if (!lastSix.has(m)) continue;
    if (!months.has(s.orgId)) months.set(s.orgId, new Set());
    months.get(s.orgId)!.add(m);
  }

  // Only orgs already in the map from here on: these facts alone are no
  // reason to score anyone.
  for (const [orgId, set] of months) if (out.has(orgId)) out.get(orgId)!.activeMonthsOfLast6 = set.size;
  for (const f of firstDeliveries) if (out.has(f.orgId)) out.get(f.orgId)!.monthsSinceFirstDelivery = monthsBetween(new Date(f.first), now);
  for (const h of held) if (out.has(h.orgId)) out.get(h.orgId)!.held = Number(h.n);
  for (const k of kycDocs) if (k.orgId && out.has(k.orgId)) out.get(k.orgId)!.kycComplete = true;
  for (const w of waivers) if (w.orgId && out.has(w.orgId)) out.get(w.orgId)!.kycComplete = true;

  for (const v of out.values()) v.netSpend = Math.round(v.netSpend);
  return out;
}

// ---------------------------------------------------------------------------
// Monthly run
// ---------------------------------------------------------------------------

export interface MonthlyRunSummary {
  periodMonth: string;
  scored: number;
  up: number;
  down: number;
  held: number;
  skipped: number;
}

/**
 * Score every org for the month that just ended and move tiers. Idempotent per
 * month: an org with a snapshot for this period is skipped, so a retry or a
 * second run the same day changes nothing.
 *
 * `periodMonth` is the month being closed: the run on 1 February scores
 * January.
 */
export async function runMonthlyScores(config: RewardsConfig, now: Date = new Date()): Promise<MonthlyRunSummary> {
  const periodMonth = runDateAfter(istMonth(now), -1).slice(0, 7);
  const summary: MonthlyRunSummary = { periodMonth, scored: 0, up: 0, down: 0, held: 0, skipped: 0 };

  const [inputs, done, orgs] = await Promise.all([
    gatherScoreInputs(now),
    prisma.loyaltyScoreSnapshot.findMany({ where: { periodMonth }, select: { orgId: true } }),
    prisma.org.findMany({ where: { deletedAt: null }, select: { id: true, clerkOrgId: true } }),
  ]);
  const doneSet = new Set(done.map((d) => d.orgId));
  const orgById = new Map(orgs.map((o) => [o.id, o]));

  for (const [orgId, input] of inputs) {
    const org = orgById.get(orgId);
    if (!org || isRewardsExcludedOrg(org) || doneSet.has(orgId)) {
      summary.skipped += 1;
      continue;
    }

    try {
      const result = computeScore(input, config.score);
      const outcome = await prisma.$transaction(async (tx) => {
        const account = await tx.rewardAccount.upsert({
          where: { orgId },
          create: { orgId },
          update: {},
          select: { id: true, currentTier: true, downgradeStrikes: true },
        });
        const rules = applyTierRules({
          currentTier: account.currentTier,
          strikes: account.downgradeStrikes,
          score: result.score,
          tiers: config.tiers,
          graceMonths: config.score.downgradeGraceMonths,
        });
        const pin = await activePinFor(orgId, now, tx);

        await tx.loyaltyScoreSnapshot.create({
          data: {
            orgId,
            periodMonth,
            score: result.score,
            factors: { factors: result.factors, penalty: result.penalty, inputs: input } as unknown as Prisma.InputJsonValue,
            scoredTier: rules.scoredTier,
            tier: rules.tier,
            previousTier: account.currentTier,
            action: pin ? "PINNED" : rules.action,
            configVersionUsed: config.version,
          },
        });
        await tx.rewardAccount.update({
          where: { id: account.id },
          data: {
            currentTier: rules.tier,
            downgradeStrikes: rules.strikes,
            lastScore: result.score,
            lastScoredMonth: periodMonth,
            ...(rules.tier !== account.currentTier ? { tierSince: now } : {}),
          },
        });
        return { rules, pinned: !!pin };
      });

      summary.scored += 1;
      const tier = tierByKey(outcome.rules.tier, config.tiers) as TierDef;
      // A pinned org is told nothing: its tier did not move.
      if (outcome.pinned) continue;
      if (outcome.rules.action === "UP") {
        summary.up += 1;
        await notifyTierChange({ orgId, periodMonth, direction: "UP", tierName: tier.name, earnPct: tier.earnPct, expiryMonths: tier.expiryMonths });
      } else if (outcome.rules.action === "DOWN") {
        summary.down += 1;
        await notifyTierChange({ orgId, periodMonth, direction: "DOWN", tierName: tier.name, earnPct: tier.earnPct, expiryMonths: tier.expiryMonths });
      } else if (outcome.rules.action === "HOLD") {
        summary.held += 1;
        const runsLeft = config.score.downgradeGraceMonths - outcome.rules.strikes;
        await notifyDowngradePending({
          orgId,
          periodMonth,
          tierName: tier.name,
          decidedOn: runDateAfter(istMonth(now), runsLeft),
        });
      }
    } catch (error) {
      // A unique clash means another run got there first. Anything else is
      // reported, and the next org carries on.
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) {
        Sentry.captureException(error, { level: "warning", tags: { location: "runMonthlyScores" }, extra: { orgId } });
      }
      summary.skipped += 1;
    }
  }

  return summary;
}
