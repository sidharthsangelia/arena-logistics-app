/**
 * lib/ledger/sales.ts
 *
 * Filtering, sorting and paging of P&L rows for the Shipments tab and the
 * export. PURE MODULE: the route handler and the table share the parameter
 * parsing, so a URL the table builds is always one the route accepts.
 */

import {
  BUSINESS_LINES,
  CUSTOMER_KINDS,
  LEDGER_PAGE_SIZE,
  LEDGER_PAGE_SIZES,
  MARGIN_SLICES,
  MAX_RANGE_DAYS,
  PNL_STATES,
  type BusinessLine,
  type CustomerKind,
  type MarginSlice,
  type PnlState,
} from "./config";
import { addMonthKey, istDayKey, istDayStart, istMonthKey, isDayKey } from "./dates";
import { groupBy, totalsOf, type MarginGroup, type MarginTotals, type PnlRow } from "./pnl";

export const SALES_SORTS = ["date", "revenue", "margin", "marginPct"] as const;
export type SalesSort = (typeof SALES_SORTS)[number];

export interface SalesParams {
  from: string; // YYYY-MM-DD, IST, inclusive
  to: string; // YYYY-MM-DD, IST, inclusive
  line: BusinessLine | "ALL";
  customerKind: CustomerKind | "ALL";
  state: PnlState | "LOSS" | "ALL";
  vendor: string; // vendor key or "ALL"
  q: string;
  page: number;
  pageSize: number;
  sort: SalesSort;
  dir: "asc" | "desc";
  group: MarginSlice | null;
}

export interface FacetOption {
  key: string;
  label: string;
}

export interface SalesPage {
  rows: PnlRow[];
  totalRows: number;
  pageCount: number;
  totals: MarginTotals;
  groups: MarginGroup[] | null;
  vendors: FacetOption[];
  range: { from: string; to: string };
}

function oneOf<T extends string>(v: string | null | undefined, list: readonly T[], fallback: T): T {
  return v && (list as readonly string[]).includes(v) ? (v as T) : fallback;
}

/** This IST month so far: the default range everywhere. */
export function defaultRange(now: Date = new Date()): { from: string; to: string } {
  return { from: `${istMonthKey(now)}-01`, to: istDayKey(now) };
}

export function parseSalesParams(sp: URLSearchParams, now: Date = new Date()): SalesParams {
  const def = defaultRange(now);
  let from = isDayKey(sp.get("from")) ? sp.get("from")! : def.from;
  let to = isDayKey(sp.get("to")) ? sp.get("to")! : def.to;
  if (from > to) [from, to] = [to, from];
  // Clamp an over-wide request rather than refusing it.
  const span = (istDayStart(to).getTime() - istDayStart(from).getTime()) / 86_400_000;
  if (span > MAX_RANGE_DAYS) from = istDayKey(new Date(istDayStart(to).getTime() - MAX_RANGE_DAYS * 86_400_000));

  const pageSize = Number(sp.get("pageSize"));
  const page = Math.max(1, Math.floor(Number(sp.get("page")) || 1));
  const group = sp.get("group");

  return {
    from,
    to,
    line: oneOf(sp.get("line"), [...BUSINESS_LINES, "ALL"] as const, "ALL"),
    customerKind: oneOf(sp.get("kind"), [...CUSTOMER_KINDS, "ALL"] as const, "ALL"),
    state: oneOf(sp.get("state"), [...PNL_STATES, "LOSS", "ALL"] as const, "ALL"),
    vendor: (sp.get("vendor") ?? "ALL").slice(0, 80) || "ALL",
    q: (sp.get("q") ?? "").trim().slice(0, 80),
    page,
    pageSize: (LEDGER_PAGE_SIZES as readonly number[]).includes(pageSize) ? pageSize : LEDGER_PAGE_SIZE,
    sort: oneOf(sp.get("sort"), SALES_SORTS, "date"),
    dir: sp.get("dir") === "asc" ? "asc" : "desc",
    group: group && (MARGIN_SLICES as readonly string[]).includes(group) ? (group as MarginSlice) : null,
  };
}

export function salesParamsToSearch(p: Partial<SalesParams>): URLSearchParams {
  const qs = new URLSearchParams();
  if (p.from) qs.set("from", p.from);
  if (p.to) qs.set("to", p.to);
  if (p.line && p.line !== "ALL") qs.set("line", p.line);
  if (p.customerKind && p.customerKind !== "ALL") qs.set("kind", p.customerKind);
  if (p.state && p.state !== "ALL") qs.set("state", p.state);
  if (p.vendor && p.vendor !== "ALL") qs.set("vendor", p.vendor);
  if (p.q) qs.set("q", p.q);
  if (p.page && p.page > 1) qs.set("page", String(p.page));
  if (p.pageSize && p.pageSize !== LEDGER_PAGE_SIZE) qs.set("pageSize", String(p.pageSize));
  if (p.sort && p.sort !== "date") qs.set("sort", p.sort);
  if (p.dir && p.dir !== "desc") qs.set("dir", p.dir);
  if (p.group) qs.set("group", p.group);
  return qs;
}

/** Half-open UTC range for the inclusive IST days in the params. */
export function rangeOf(p: Pick<SalesParams, "from" | "to">): { from: Date; to: Date } {
  const end = istDayStart(p.to);
  return { from: istDayStart(p.from), to: new Date(end.getTime() + 86_400_000) };
}

export function filterSales(rows: readonly PnlRow[], p: SalesParams): PnlRow[] {
  const q = p.q.toLowerCase();
  return rows.filter((r) => {
    if (p.line !== "ALL" && !r.legs.some((l) => l.line === p.line)) return false;
    if (p.customerKind !== "ALL" && r.customerKind !== p.customerKind) return false;
    if (p.state === "LOSS" ? !r.isLoss : p.state !== "ALL" && r.state !== p.state) return false;
    if (p.vendor !== "ALL" && !r.legs.some((l) => l.vendorKey === p.vendor)) return false;
    if (q) {
      const hay = `${r.reference} ${r.awb ?? ""} ${r.customerName} ${r.destinationName}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function sortValue(r: PnlRow, s: SalesSort): number {
  switch (s) {
    case "revenue":
      return r.revenue;
    case "margin":
      return r.margin ?? Number.NEGATIVE_INFINITY;
    case "marginPct":
      return r.marginPct ?? Number.NEGATIVE_INFINITY;
    default:
      return Date.parse(r.date);
  }
}

export function pageSales(rows: readonly PnlRow[], p: SalesParams): SalesPage {
  const filtered = filterSales(rows, p);
  const dir = p.dir === "asc" ? 1 : -1;
  const sorted = [...filtered].sort((a, b) => dir * (sortValue(a, p.sort) - sortValue(b, p.sort)));
  const pageCount = Math.max(1, Math.ceil(sorted.length / p.pageSize));
  const page = Math.min(p.page, pageCount);

  const vendors = new Map<string, string>();
  for (const r of rows) for (const l of r.legs) vendors.set(l.vendorKey, l.vendorName);

  return {
    rows: sorted.slice((page - 1) * p.pageSize, page * p.pageSize),
    totalRows: sorted.length,
    pageCount,
    totals: totalsOf(filtered),
    groups: p.group ? groupBy(filtered, p.group) : null,
    vendors: [...vendors.entries()]
      .map(([key, label]) => ({ key, label }))
      .sort((a, b) => a.label.localeCompare(b.label)),
    range: { from: p.from, to: p.to },
  };
}

/** Quick picks for the date filter. */
export function rangePresets(now: Date = new Date()): { key: string; label: string; from: string; to: string }[] {
  const m = istMonthKey(now);
  const today = istDayKey(now);
  const last = addMonthKey(m, -1);
  const lastEnd = istDayKey(new Date(istDayStart(`${m}-01`).getTime() - 1));
  const [y, mm] = m.split("-").map(Number);
  const fyYear = mm >= 4 ? y : y - 1;
  return [
    { key: "this-month", label: "This month", from: `${m}-01`, to: today },
    { key: "last-month", label: "Last month", from: `${last}-01`, to: lastEnd },
    { key: "last-90", label: "Last 90 days", from: istDayKey(new Date(now.getTime() - 89 * 86_400_000)), to: today },
    { key: "this-fy", label: "This financial year", from: `${fyYear}-04-01`, to: today },
  ];
}
