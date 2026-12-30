/**
 * lib/ledger/pnl.ts
 *
 * Per-sale profit and loss, and the roll-ups built from it (docs/adminLedger.md
 * section 5). PURE MODULE: the queries in pnl.server.ts load plain inputs and
 * hand them here, so every rule below is unit tested without a database.
 *
 * A "sale" is either a booked shipment or a manual invoice. Both end up as a
 * PnlRow, so one table, one export and one set of totals cover them.
 */

import type { BusinessLine, CustomerKind, MarginSlice, PnlState } from "./config";
import { BUSINESS_LINE_LABELS } from "./config";
import { estimateVendorCostExGst, exGst, marginPercent, round2 } from "./money";

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

export interface ShipmentPnlInput {
  id: string;
  shipmentNumber: string;
  awb: string | null;
  bookedAt: Date;
  mode: "INTERNATIONAL" | "DOMESTIC";
  cancelled: boolean;
  customerKey: string;
  customerName: string;
  customerKind: CustomerKind;
  vendorKey: string;
  vendorName: string;
  firstMileVendorKey: string | null;
  firstMileVendorName: string | null;
  destinationKey: string;
  destinationName: string;
  gstRatePercent: number;
  /** Tax inclusive service price, after markup, before discounts. */
  quotedTotal: number;
  /** Tax inclusive door pickup price, 0 without pickup. */
  firstMileCharge: number;
  /** What the customer paid after coupon and points, when something came off. */
  netPayable: number | null;
  markupPercent: number | null;
  /** Ex GST, frozen at booking. Null on older rows. */
  estimatedVendorCost: number | null;
  estimatedFirstMileCost: number | null;
  /** Taxable value on the booking's tax invoice, when one exists. */
  invoiceTaxable: number | null;
  /** GST on the booking's tax invoice, when one exists. */
  invoiceTax: number | null;
  /**
   * Ex GST cost from posted vendor bills per leg, credit notes netted. Null
   * while no bill line is matched to that leg. Optional so older callers and
   * tests read as "nothing billed".
   */
  billedMain?: number | null;
  billedFirstMile?: number | null;
  /** A matched bill line is over the variance limit and not yet decided. */
  hasDispute?: boolean;
}

export interface ManualPnlInput {
  id: string;
  invoiceNumber: string;
  issuedAt: Date;
  mode: "INTERNATIONAL" | "DOMESTIC";
  creditNote: boolean;
  customerKey: string;
  customerName: string;
  customerKind: CustomerKind;
  taxableValue: number;
  totalTax: number;
  /** Ex GST vendor cost saved by the bulk import. Null when raised by hand. */
  importCost: number | null;
  importVendorName: string | null;
}

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

/** One leg of a sale, for the business line slice. */
export interface PnlLeg {
  line: BusinessLine;
  vendorKey: string;
  vendorName: string;
  revenue: number;
  cost: number | null;
}

export interface PnlRow {
  kind: "SHIPMENT" | "MANUAL_INVOICE";
  id: string;
  /** ARN for a shipment, invoice number for a manual invoice. */
  reference: string;
  awb: string | null;
  date: string; // ISO
  customerKey: string;
  customerName: string;
  customerKind: CustomerKind;
  vendorKey: string;
  vendorName: string;
  destinationKey: string;
  destinationName: string;
  businessLine: BusinessLine;
  /** What the customer paid, tax inclusive, after discounts. */
  gross: number;
  /** Coupon and points taken off, tax inclusive. */
  discount: number;
  gst: number;
  /** Ex GST. */
  revenue: number;
  revenueMain: number;
  revenueFirstMile: number;
  /** Ex GST. Null when no cost is held. */
  cost: number | null;
  costMain: number | null;
  costFirstMile: number | null;
  /** Where the cost figure came from. */
  costSource: "BOOKING" | "FORMULA" | "IMPORT" | "BILL" | "NONE";
  margin: number | null;
  marginPct: number | null;
  state: PnlState;
  isLoss: boolean;
  legs: PnlLeg[];
}

// ---------------------------------------------------------------------------
// Shipments
// ---------------------------------------------------------------------------

export function shipmentPnl(s: ShipmentPnlInput): PnlRow {
  const listGross = round2(s.quotedTotal + s.firstMileCharge);
  const gross = s.netPayable != null ? round2(s.netPayable) : listGross;
  const discount = round2(Math.max(0, listGross - gross));

  // The tax invoice is the truth for revenue. Without one yet, work it back
  // from what the customer paid, exactly as the invoice will.
  const revenueAll =
    s.invoiceTaxable != null ? round2(s.invoiceTaxable) : exGst(gross, s.gstRatePercent);
  const gst = s.invoiceTax != null ? round2(s.invoiceTax) : round2(gross - revenueAll);

  // Split revenue between the two legs in proportion to their list price, so a
  // discount lands on both rather than all on the main leg.
  const fmShare = listGross > 0 ? s.firstMileCharge / listGross : 0;
  const revenueFirstMile = round2(revenueAll * fmShare);
  const revenueMain = round2(revenueAll - revenueFirstMile);

  let costSource: PnlRow["costSource"] = "BOOKING";
  let costMain = s.estimatedVendorCost;
  if (costMain == null) {
    costMain = estimateVendorCostExGst(s.quotedTotal, s.markupPercent, s.gstRatePercent);
    costSource = costMain == null ? "NONE" : "FORMULA";
  }
  let costFirstMile: number | null = 0;
  if (s.firstMileCharge > 0) {
    costFirstMile =
      s.estimatedFirstMileCost ??
      estimateVendorCostExGst(s.firstMileCharge, s.markupPercent, s.gstRatePercent);
    if (s.estimatedFirstMileCost == null && costSource === "BOOKING") costSource = "FORMULA";
  }
  // A vendor's bill replaces the estimate leg by leg.
  const billedMain = s.billedMain ?? null;
  const billedFm = s.billedFirstMile ?? null;
  if (billedMain != null) costMain = billedMain;
  if (s.firstMileCharge > 0 && billedFm != null) costFirstMile = billedFm;
  const fullyBilled = billedMain != null && (s.firstMileCharge > 0 ? billedFm != null : true);
  if (fullyBilled) costSource = "BILL";
  const costKnown = costMain != null && costFirstMile != null;

  const line: BusinessLine = s.mode === "DOMESTIC" ? "DOMESTIC" : "INTERNATIONAL";
  const legs: PnlLeg[] = [
    { line, vendorKey: s.vendorKey, vendorName: s.vendorName, revenue: revenueMain, cost: costMain },
  ];
  if (s.firstMileCharge > 0) {
    legs.push({
      line: "FIRST_MILE",
      vendorKey: s.firstMileVendorKey ?? "unknown",
      vendorName: s.firstMileVendorName ?? "Unknown vendor",
      revenue: revenueFirstMile,
      cost: costFirstMile,
    });
  }

  const base = {
    kind: "SHIPMENT" as const,
    id: s.id,
    reference: s.shipmentNumber,
    awb: s.awb,
    date: s.bookedAt.toISOString(),
    customerKey: s.customerKey,
    customerName: s.customerName,
    customerKind: s.customerKind,
    vendorKey: s.vendorKey,
    vendorName: s.vendorName,
    destinationKey: s.destinationKey,
    destinationName: s.destinationName,
    businessLine: line,
  };

  // A cancelled booking was refunded: nothing earned. Whatever the vendor
  // still billed for it (a cancellation fee) is a real cost.
  if (s.cancelled) {
    const fee = round2((billedMain ?? 0) + (billedFm ?? 0));
    return {
      ...base,
      gross: 0,
      discount: 0,
      gst: 0,
      revenue: 0,
      revenueMain: 0,
      revenueFirstMile: 0,
      cost: fee,
      costMain: billedMain ?? 0,
      costFirstMile: billedFm ?? 0,
      costSource: fee ? "BILL" : costSource,
      margin: round2(-fee),
      marginPct: null,
      state: "CANCELLED",
      isLoss: fee > 0,
      legs: legs.map((l) => ({ ...l, revenue: 0, cost: l.line === "FIRST_MILE" ? (billedFm ?? 0) : (billedMain ?? 0) })),
    };
  }

  const cost = costKnown ? round2(costMain! + costFirstMile!) : null;
  const margin = cost != null ? round2(revenueAll - cost) : null;

  return {
    ...base,
    gross,
    discount,
    gst,
    revenue: revenueAll,
    revenueMain,
    revenueFirstMile,
    cost,
    costMain,
    costFirstMile: s.firstMileCharge > 0 ? costFirstMile : null,
    costSource: costKnown ? costSource : "NONE",
    margin,
    marginPct: margin != null ? marginPercent(margin, revenueAll) : null,
    state: s.hasDispute ? "DISPUTE" : fullyBilled ? "BILLED" : costKnown ? "ESTIMATED" : "NO_COST",
    isLoss: margin != null && margin < 0,
    legs,
  };
}

// ---------------------------------------------------------------------------
// Manual invoices
// ---------------------------------------------------------------------------

export function manualPnl(m: ManualPnlInput): PnlRow {
  const sign = m.creditNote ? -1 : 1;
  const revenue = round2(sign * m.taxableValue);
  const gst = round2(sign * m.totalTax);
  const cost = m.importCost != null ? round2(sign * m.importCost) : null;
  const margin = cost != null ? round2(revenue - cost) : null;
  const vendorName = m.importVendorName ?? "Not recorded";
  const vendorKey = m.importVendorName ? `import:${m.importVendorName.toLowerCase()}` : "none";

  return {
    kind: "MANUAL_INVOICE",
    id: m.id,
    reference: m.invoiceNumber,
    awb: null,
    date: m.issuedAt.toISOString(),
    customerKey: m.customerKey,
    customerName: m.customerName,
    customerKind: m.customerKind,
    vendorKey,
    vendorName,
    destinationKey: m.mode === "DOMESTIC" ? "domestic:manual" : "intl:manual",
    destinationName: m.mode === "DOMESTIC" ? "Domestic (manual)" : "International (manual)",
    businessLine: "OFF_PLATFORM",
    gross: round2(revenue + gst),
    discount: 0,
    gst,
    revenue,
    revenueMain: revenue,
    revenueFirstMile: 0,
    cost,
    costMain: cost,
    costFirstMile: null,
    costSource: cost != null ? "IMPORT" : "NONE",
    margin,
    marginPct: margin != null ? marginPercent(margin, revenue) : null,
    // A bulk import's cost came off the vendor's own sheet, so it is billed.
    state: cost != null ? "BILLED" : "NO_COST",
    isLoss: margin != null && margin < 0,
    legs: [{ line: "OFF_PLATFORM", vendorKey, vendorName, revenue, cost }],
  };
}

// ---------------------------------------------------------------------------
// Totals and roll-ups
// ---------------------------------------------------------------------------

export interface MarginTotals {
  count: number;
  cancelled: number;
  revenue: number;
  /** Revenue on sales whose cost is known. Margin % divides by this. */
  revenueWithCost: number;
  /** Revenue on sales with no cost recorded, left out of margin. */
  revenueNoCost: number;
  cost: number;
  margin: number;
  marginPct: number | null;
  /** Share of revenueWithCost whose cost is still an estimate, 0 to 100. */
  estimatedSharePct: number;
  lossCount: number;
  gst: number;
}

export function emptyTotals(): MarginTotals {
  return {
    count: 0,
    cancelled: 0,
    revenue: 0,
    revenueWithCost: 0,
    revenueNoCost: 0,
    cost: 0,
    margin: 0,
    marginPct: null,
    estimatedSharePct: 0,
    lossCount: 0,
    gst: 0,
  };
}

interface Acc extends MarginTotals {
  estimatedRevenue: number;
}

function addPart(
  acc: Acc,
  p: { revenue: number; cost: number | null; gst: number; state: PnlState; isLoss: boolean },
  countIt: boolean,
): void {
  if (countIt) {
    if (p.state === "CANCELLED") acc.cancelled += 1;
    else acc.count += 1;
    if (p.isLoss) acc.lossCount += 1;
  }
  if (p.state === "CANCELLED") {
    // Only a cancellation fee the vendor billed reaches the totals.
    if (p.cost) {
      acc.cost += p.cost;
      acc.margin -= p.cost;
    }
    return;
  }
  acc.revenue += p.revenue;
  acc.gst += p.gst;
  if (p.cost == null) {
    acc.revenueNoCost += p.revenue;
    return;
  }
  acc.revenueWithCost += p.revenue;
  acc.cost += p.cost;
  acc.margin += p.revenue - p.cost;
  if (p.state === "ESTIMATED") acc.estimatedRevenue += p.revenue;
}

function finish(acc: Acc): MarginTotals {
  const { estimatedRevenue, ...t } = acc;
  return {
    ...t,
    revenue: round2(t.revenue),
    revenueWithCost: round2(t.revenueWithCost),
    revenueNoCost: round2(t.revenueNoCost),
    cost: round2(t.cost),
    margin: round2(t.margin),
    gst: round2(t.gst),
    marginPct: marginPercent(t.margin, t.revenueWithCost),
    estimatedSharePct:
      t.revenueWithCost > 0 ? round2((estimatedRevenue / t.revenueWithCost) * 100) : 0,
  };
}

function newAcc(): Acc {
  return { ...emptyTotals(), estimatedRevenue: 0 };
}

export function totalsOf(rows: readonly PnlRow[]): MarginTotals {
  const acc = newAcc();
  for (const r of rows) addPart(acc, r, true);
  return finish(acc);
}

export interface MarginGroup extends MarginTotals {
  key: string;
  label: string;
}

/**
 * Group sales by one slice. The business line and vendor slices split a
 * shipment with door pickup into its two legs, so first mile (and the courier
 * that carried it) shows on its own; customer and destination keep the sale
 * whole.
 */
export function groupBy(rows: readonly PnlRow[], slice: MarginSlice): MarginGroup[] {
  const groups = new Map<string, { label: string; acc: Acc }>();
  const get = (key: string, label: string) => {
    let g = groups.get(key);
    if (!g) {
      g = { label, acc: newAcc() };
      groups.set(key, g);
    }
    return g.acc;
  };

  for (const r of rows) {
    if (slice === "businessLine" || slice === "vendor") {
      r.legs.forEach((leg, i) => {
        addPart(
          slice === "vendor"
            ? get(leg.vendorKey, leg.vendorName)
            : get(leg.line, BUSINESS_LINE_LABELS[leg.line]),
          {
            revenue: leg.revenue,
            cost: leg.cost,
            // GST sits with the main leg; splitting it adds nothing here.
            gst: i === 0 ? r.gst : 0,
            state: r.state,
            isLoss: r.isLoss,
          },
          true,
        );
      });
      continue;
    }
    const [key, label] =
      slice === "customer"
        ? [r.customerKey, r.customerName]
        : [r.destinationKey, r.destinationName];
    addPart(get(key, label), r, true);
  }

  return [...groups.entries()]
    .map(([key, g]) => ({ key, label: g.label, ...finish(g.acc) }))
    .sort((a, b) => b.revenue - a.revenue);
}
