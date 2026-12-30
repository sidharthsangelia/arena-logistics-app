/**
 * lib/ledger/overview.server.ts
 *
 * The numbers behind the ledger overview: "Are we making money?" this month
 * against last, a 12 month trend, the sales that lost money, and margin by
 * business line.
 *
 * One load serves every section. The page streams four sections behind their
 * own skeletons; React's cache() makes them share a single read of the year's
 * sales instead of four.
 */

import "server-only";

import { cache } from "react";

import { type MarginGroup, type MarginTotals, type PnlRow, groupBy, totalsOf } from "./pnl";
import { loadPnlRows } from "./pnl.server";
import { gatewayFees } from "./bank/bank.server";
import {
  LEDGER_HISTORY_START,
  addMonthKey,
  istMonthKey,
  istMonthStart,
  monthKeysBetween,
  monthLabel,
} from "./dates";

export interface TrendPoint {
  month: string;
  label: string;
  revenue: number;
  margin: number;
  marginPct: number | null;
  estimatedSharePct: number;
}

export interface OverviewData {
  thisMonth: string;
  lastMonth: string;
  current: MarginTotals;
  previous: MarginTotals;
  /** Last month up to the same day of the month, for a fair comparison. */
  previousToDate: MarginTotals;
  trend: TrendPoint[];
  losses: PnlRow[];
  byLine: MarginGroup[];
  /** Razorpay fees without GST: a cost line of their own, under margin. */
  fees: { current: number; previous: number; previousToDate: number };
}

const loadYear = cache(async (fromIso: string, toIso: string) =>
  loadPnlRows(new Date(fromIso), new Date(toIso)),
);

export const getOverviewData = cache(async (nowIso?: string): Promise<OverviewData> => {
  const now = nowIso ? new Date(nowIso) : new Date();
  const thisMonth = istMonthKey(now);
  const lastMonth = addMonthKey(thisMonth, -1);
  const first = addMonthKey(thisMonth, -11) < LEDGER_HISTORY_START ? LEDGER_HISTORY_START : addMonthKey(thisMonth, -11);
  const months = monthKeysBetween(first, thisMonth);

  const rows = await loadYear(istMonthStart(first).toISOString(), istMonthStart(addMonthKey(thisMonth, 1)).toISOString());

  const byMonth = new Map<string, PnlRow[]>(months.map((m) => [m, []]));
  for (const r of rows) byMonth.get(istMonthKey(new Date(r.date)))?.push(r);

  const current = byMonth.get(thisMonth) ?? [];
  const previous = byMonth.get(lastMonth) ?? [];

  // Same point in last month: the elapsed share of this month, applied to last.
  const elapsed = now.getTime() - istMonthStart(thisMonth).getTime();
  const cutoff = istMonthStart(lastMonth).getTime() + elapsed;
  const previousToDate = previous.filter((r) => new Date(r.date).getTime() < cutoff);
  const [feesNow, feesPrev, feesPrevToDate] = await Promise.all([
    gatewayFees(istMonthStart(thisMonth), now),
    gatewayFees(istMonthStart(lastMonth), istMonthStart(thisMonth)),
    gatewayFees(istMonthStart(lastMonth), new Date(cutoff)),
  ]);

  const trend = months.map((m) => {
    const t = totalsOf(byMonth.get(m) ?? []);
    return {
      month: m,
      label: monthLabel(m),
      revenue: t.revenue,
      margin: t.margin,
      marginPct: t.marginPct,
      estimatedSharePct: t.estimatedSharePct,
    };
  });

  return {
    thisMonth,
    lastMonth,
    current: totalsOf(current),
    previous: totalsOf(previous),
    previousToDate: totalsOf(previousToDate),
    trend,
    losses: current
      .filter((r) => r.isLoss)
      .sort((a, b) => (a.margin ?? 0) - (b.margin ?? 0))
      .slice(0, 8),
    byLine: groupBy(current, "businessLine"),
    fees: { current: feesNow, previous: feesPrev, previousToDate: feesPrevToDate },
  };
});
