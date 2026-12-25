/**
 * lib/rewards/report.ts
 *
 * The liability report (rewardsSystem.md section 17): what Arena owes in
 * points, what is coming, and what the program has cost. Server only, admin
 * only. Points outstanding are a liability in the books, so finance reads
 * this.
 *
 * Twelve months of ledger rows are bucketed in memory by IST month. At Arena's
 * volume that is a few thousand rows; if it ever is not, this is the one place
 * to move to SQL grouping.
 */

import "server-only";

import { prisma } from "@/utils/db";
import { RewardTxnStatus, RewardTxnType, ShipmentStatus } from "@/generated/prisma";
import { taxTreatmentFor } from "@/lib/invoices/tax/config";

import { addMonths } from "./earn";
import { BATCH_TYPES } from "./ledger";
import { getRewardsConfig } from "./liveConfig";
import { istMonth, runDateAfter } from "./score";

export interface LiabilityMonth {
  month: string; // "2027-01"
  issued: number;
  redeemed: number;
  expired: number;
  couponDiscount: number;
}

export interface LiabilityReport {
  available: number;
  pending: number;
  expiring30: number;
  expiring90: number;
  accounts: number;
  months: LiabilityMonth[];
  /** Last 12 months, rupees. */
  totals: { issued: number; redeemed: number; expired: number; couponDiscount: number; markupEarned: number };
  /** Coupon plus points taken off bookings, as a share of the markup earned on all bookings. Null with no markup. */
  discountShareOfMarkup: number | null;
  /** Points issued as a share of markup earned. */
  issuedShareOfMarkup: number | null;
  tiers: { key: string; name: string; orgs: number }[];
  configVersion: string;
}

/** Arena's markup inside a tax-inclusive gross: preTax - preTax / (1 + markup). */
export function markupEarnedOf(gross: number, markupPercent: number, gstRatePercent: number): number {
  if (!(gross > 0) || !(markupPercent > 0)) return 0;
  const preTax = (gross * 100) / (100 + gstRatePercent);
  return preTax - preTax / (1 + markupPercent / 100);
}

export async function getLiabilityReport(now: Date = new Date()): Promise<LiabilityReport> {
  const config = await getRewardsConfig();
  const since = addMonths(now, -12);
  const in30 = new Date(now.getTime() + 30 * 86_400_000);
  const in90 = new Date(now.getTime() + 90 * 86_400_000);

  const [balances, exp30, exp90, rows, shipments, tierCounts] = await Promise.all([
    prisma.rewardAccount.aggregate({ _sum: { availablePoints: true, pendingPoints: true }, _count: { _all: true } }),
    prisma.rewardTransaction.aggregate({
      where: { status: RewardTxnStatus.AVAILABLE, type: { in: BATCH_TYPES }, remainingPoints: { gt: 0 }, expiresAt: { lte: in30 } },
      _sum: { remainingPoints: true },
    }),
    prisma.rewardTransaction.aggregate({
      where: { status: RewardTxnStatus.AVAILABLE, type: { in: BATCH_TYPES }, remainingPoints: { gt: 0 }, expiresAt: { lte: in90 } },
      _sum: { remainingPoints: true },
    }),
    prisma.rewardTransaction.findMany({
      where: {
        OR: [
          { vestedAt: { gte: since }, type: { in: BATCH_TYPES } },
          { createdAt: { gte: since }, type: { in: [RewardTxnType.REDEEM, RewardTxnType.EXPIRE, RewardTxnType.ADJUSTMENT_DEBIT] } },
        ],
      },
      select: { type: true, status: true, points: true, vestedAt: true, createdAt: true },
    }),
    prisma.shipment.findMany({
      where: {
        createdAt: { gte: since },
        status: { notIn: [ShipmentStatus.DRAFT, ShipmentStatus.PENDING_PAYMENT, ShipmentStatus.CANCELLED] },
      },
      select: {
        createdAt: true,
        mode: true,
        quotedTotal: true,
        firstMileCharge: true,
        pickupIncluded: true,
        markupPercentApplied: true,
        couponDiscount: true,
        pointsRedeemed: true,
      },
    }),
    prisma.rewardAccount.groupBy({ by: ["currentTier"], _count: { _all: true } }),
  ]);

  const months: LiabilityMonth[] = Array.from({ length: 12 }, (_, i) => ({
    month: runDateAfter(istMonth(now), i - 11).slice(0, 7),
    issued: 0,
    redeemed: 0,
    expired: 0,
    couponDiscount: 0,
  }));
  const byMonth = new Map(months.map((m) => [m.month, m]));

  for (const r of rows) {
    if (r.type === RewardTxnType.REDEEM) {
      // A redemption later refunded (VOIDED) cost nothing.
      if (r.status === RewardTxnStatus.CONSUMED) {
        const m = byMonth.get(istMonth(r.createdAt));
        if (m) m.redeemed += r.points;
      }
    } else if (r.type === RewardTxnType.EXPIRE) {
      const m = byMonth.get(istMonth(r.createdAt));
      if (m) m.expired += r.points;
    } else if (r.type === RewardTxnType.ADJUSTMENT_DEBIT) {
      // Removed by hand: reduces what was issued that month.
      const m = byMonth.get(istMonth(r.createdAt));
      if (m) m.issued -= r.points;
    } else if (r.vestedAt) {
      const m = byMonth.get(istMonth(r.vestedAt));
      if (m) m.issued += r.points;
    }
  }

  let markupEarned = 0;
  let discountTotal = 0;
  for (const s of shipments) {
    const gross =
      Number(s.quotedTotal ?? 0) + (s.pickupIncluded ? Number(s.firstMileCharge ?? 0) : 0);
    markupEarned += markupEarnedOf(gross, Number(s.markupPercentApplied ?? 0), taxTreatmentFor(s.mode).ratePercent);
    const coupon = Number(s.couponDiscount ?? 0);
    discountTotal += coupon + (s.pointsRedeemed ?? 0);
    const m = byMonth.get(istMonth(s.createdAt));
    if (m) m.couponDiscount += coupon;
  }

  const totals = months.reduce(
    (a, m) => ({
      issued: a.issued + m.issued,
      redeemed: a.redeemed + m.redeemed,
      expired: a.expired + m.expired,
      couponDiscount: a.couponDiscount + m.couponDiscount,
      markupEarned: a.markupEarned,
    }),
    { issued: 0, redeemed: 0, expired: 0, couponDiscount: 0, markupEarned: Math.round(markupEarned) },
  );
  for (const m of months) m.couponDiscount = Math.round(m.couponDiscount);
  totals.couponDiscount = Math.round(totals.couponDiscount);

  const countBy = new Map(tierCounts.map((t) => [t.currentTier, t._count._all]));
  const tiers = config.tiers.map((t, i) => ({
    key: t.key,
    name: t.name,
    // Accounts never scored sit in the lowest tier.
    orgs: (countBy.get(t.key) ?? 0) + (i === 0 ? countBy.get(null) ?? 0 : 0),
  }));

  return {
    available: balances._sum.availablePoints ?? 0,
    pending: balances._sum.pendingPoints ?? 0,
    expiring30: exp30._sum.remainingPoints ?? 0,
    expiring90: exp90._sum.remainingPoints ?? 0,
    accounts: balances._count._all,
    months,
    totals,
    discountShareOfMarkup: markupEarned > 0 ? discountTotal / markupEarned : null,
    issuedShareOfMarkup: markupEarned > 0 ? totals.issued / markupEarned : null,
    tiers,
    configVersion: config.version,
  };
}
