/**
 * lib/ledger/vendorBills/rules.ts
 *
 * The rules a vendor bill is held to (docs/adminLedger.md section 6). PURE
 * MODULE: the upload route, the background reader, the review screen and the
 * tests all apply exactly these.
 */

import { round2 } from "../money";

// ---------------------------------------------------------------------------
// Limits
// ---------------------------------------------------------------------------

/**
 * A billed line within this of what we expected is accepted without asking.
 * Either test is enough (decided 2026-12-26): a Rs 300 parcel may be Rs 20 off,
 * a Rs 20,000 one may be 2% (Rs 400) off. Revisit after the first month.
 */
export const VARIANCE_LIMIT_RUPEES = 20;
export const VARIANCE_LIMIT_PERCENT = 2;

/** Lines must add up to the typed bill total within this, for rounding. */
export const TOTAL_TOLERANCE_RUPEES = 1;

/** GST on a bill is expected at this rate of taxable value. */
export const EXPECTED_GST_PERCENT = 18;
/** How far GST may stray from the expected rate before it is flagged. */
export const GST_TOLERANCE_PERCENT = 0.5;

/** A portal balance this far from ours goes to the Inbox. */
export const WALLET_GAP_LIMIT_RUPEES = 100;

export const DEFAULT_TERMS_DAYS = 30;

export const BILL_TYPE_LABELS = {
  INVOICE: "Invoice",
  CREDIT_NOTE: "Credit note",
  DEBIT_NOTE: "Debit note",
} as const;
export type BillType = keyof typeof BILL_TYPE_LABELS;

export const BILL_STATUS_LABELS = {
  READING: "Reading",
  NEEDS_REVIEW: "Needs review",
  POSTED: "Posted",
  VOID: "Void",
} as const;
export type BillStatus = keyof typeof BILL_STATUS_LABELS;

export const LINE_STATUS_LABELS = {
  MATCHED: "Matched",
  AUTO_ACCEPTED: "Within limit",
  DISPUTE: "Over limit",
  UNMATCHED: "No shipment found",
  DUPLICATE: "Billed before",
  RESOLVED: "Resolved",
  IGNORED: "Ignored",
} as const;
export type LineStatus = keyof typeof LINE_STATUS_LABELS;

/** Statuses that wait for a person in the Inbox. */
export const OPEN_LINE_STATUSES: readonly LineStatus[] = ["DISPUTE", "UNMATCHED", "DUPLICATE"];

export const READER_LABELS = {
  AI: "AI reads the PDF",
  SHEET: "Excel or CSV statement",
  MANUAL: "Lines pasted in",
} as const;
export type BillReader = keyof typeof READER_LABELS;

export const PAID_FROM_LABELS = {
  UNPAID: "To be paid",
  VENDOR_WALLET: "Vendor wallet",
  BANK: "Paid from the bank",
} as const;

export const PAYMENT_METHOD_LABELS = {
  BANK_TRANSFER: "Bank transfer",
  UPI: "UPI",
  CHEQUE: "Cheque",
  CASH: "Cash",
  CARD: "Card",
  OTHER: "Other",
} as const;
export type PaymentMethod = keyof typeof PAYMENT_METHOD_LABELS;

/** The six vendors the app books with, and how each starts out. Editable later. */
export const VENDOR_SEED: ReadonlyArray<{
  key: string;
  legalName: string;
  paymentMode: "PREPAID" | "CREDIT";
  reader: BillReader;
}> = [
  { key: "aramex", legalName: "Aramex India", paymentMode: "CREDIT", reader: "AI" },
  { key: "shipmozo", legalName: "Shipmozo", paymentMode: "PREPAID", reader: "AI" },
  { key: "skart", legalName: "sKart", paymentMode: "CREDIT", reader: "AI" },
  { key: "speedopost", legalName: "SpeedoPost", paymentMode: "CREDIT", reader: "AI" },
  { key: "shipglobal", legalName: "ShipGlobal", paymentMode: "CREDIT", reader: "AI" },
  { key: "delipack", legalName: "Delipack (LogiBuddy)", paymentMode: "CREDIT", reader: "SHEET" },
];

// ---------------------------------------------------------------------------
// Lines
// ---------------------------------------------------------------------------

/** One line as a reader hands it over, before matching. */
export interface ReadLine {
  lineNo: number;
  awb: string;
  taxable: number;
  gst: number;
  total: number;
  /**
   * Other keys this line may be filed under: the column a bulk invoice import
   * keys its shipments by (Delipack's is LRN, not the waybill). Only sheets
   * carry these.
   */
  altKeys?: string[];
  raw?: Record<string, unknown>;
}

/** Waybills are compared without spaces, dashes or case. */
export function normaliseAwb(awb: string): string {
  return String(awb ?? "").replace(/[\s-]/g, "").toUpperCase();
}

export function withinVariance(billed: number, expected: number): boolean {
  const diff = Math.abs(billed - expected);
  if (diff <= VARIANCE_LIMIT_RUPEES) return true;
  return expected > 0 && (diff / expected) * 100 <= VARIANCE_LIMIT_PERCENT;
}

/**
 * The status a matched line starts with. Credit and debit notes are matched but
 * never variance tested: they are corrections to an amount already judged.
 */
export function judgeLine(p: {
  found: boolean;
  duplicate: boolean;
  billType: BillType;
  taxable: number;
  expected: number | null;
}): { status: LineStatus; variance: number | null } {
  if (!p.found) return { status: "UNMATCHED", variance: null };
  if (p.duplicate) return { status: "DUPLICATE", variance: null };
  if (p.billType !== "INVOICE" || p.expected == null) return { status: "MATCHED", variance: null };
  const variance = round2(p.taxable - p.expected);
  return { status: withinVariance(p.taxable, p.expected) ? "AUTO_ACCEPTED" : "DISPUTE", variance };
}

// ---------------------------------------------------------------------------
// Bill checks
// ---------------------------------------------------------------------------

export interface BillCheck {
  key: "lines" | "taxable" | "gst" | "total" | "gstRate" | "matched" | "duplicates";
  label: string;
  ok: boolean;
  /** Blocking checks keep the bill in review; a warning only informs. */
  blocking: boolean;
  detail: string;
}

export function runBillChecks(
  header: { taxableTotal: number; gstTotal: number; billTotal: number },
  lines: ReadonlyArray<{ taxable: number; gst: number; total: number; status: LineStatus }>,
): BillCheck[] {
  // Ignored lines still count: they are printed on the bill and in its total.
  // Ignoring only keeps them off a shipment's cost.
  const counted = lines;
  const sum = (k: "taxable" | "gst" | "total") => round2(counted.reduce((s, l) => s + l[k], 0));
  const taxable = sum("taxable");
  const gst = sum("gst");
  const total = sum("total");
  const near = (a: number, b: number) => Math.abs(a - b) <= TOTAL_TOLERANCE_RUPEES;
  const money = (n: number) => `Rs ${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const unmatched = lines.filter((l) => l.status === "UNMATCHED").length;
  const duplicates = lines.filter((l) => l.status === "DUPLICATE").length;
  const gstRate = header.taxableTotal > 0 ? (header.gstTotal / header.taxableTotal) * 100 : 0;

  return [
    {
      key: "lines",
      label: "Lines were read",
      ok: lines.length > 0,
      blocking: true,
      detail: `${lines.length} line${lines.length === 1 ? "" : "s"}`,
    },
    {
      key: "taxable",
      label: "Lines add up to the taxable total",
      ok: near(taxable, header.taxableTotal),
      blocking: true,
      detail: `Lines ${money(taxable)}, bill ${money(header.taxableTotal)}`,
    },
    {
      key: "gst",
      label: "Line GST adds up to the bill's GST",
      ok: near(gst, header.gstTotal),
      blocking: true,
      detail: `Lines ${money(gst)}, bill ${money(header.gstTotal)}`,
    },
    {
      key: "total",
      label: "Lines add up to the bill total",
      ok: near(total, header.billTotal) && near(header.taxableTotal + header.gstTotal, header.billTotal),
      blocking: true,
      detail: `Lines ${money(total)}, bill ${money(header.billTotal)}`,
    },
    {
      key: "gstRate",
      label: `GST is ${EXPECTED_GST_PERCENT}% of taxable`,
      ok: header.taxableTotal === 0 || Math.abs(gstRate - EXPECTED_GST_PERCENT) <= GST_TOLERANCE_PERCENT,
      blocking: false,
      detail: `${gstRate.toFixed(2)}% on this bill`,
    },
    {
      key: "matched",
      label: "Every AWB is one of our shipments",
      ok: unmatched === 0,
      blocking: true,
      detail: unmatched ? `${unmatched} not found` : "All found",
    },
    {
      key: "duplicates",
      label: "No AWB was billed before",
      ok: duplicates === 0,
      blocking: true,
      detail: duplicates ? `${duplicates} already on another bill` : "None",
    },
  ];
}

export function checksPass(checks: readonly BillCheck[]): boolean {
  return checks.every((c) => c.ok || !c.blocking);
}

/** A bill's due date from its date and the vendor's terms. */
export function dueDateFor(billDate: Date, termsDays: number): Date {
  return new Date(billDate.getTime() + Math.max(0, termsDays) * 86_400_000);
}

// ---------------------------------------------------------------------------
// Readers that need no AI
// ---------------------------------------------------------------------------

function toAmount(v: unknown): number {
  if (typeof v === "number") return v;
  const n = Number(String(v ?? "").replace(/[₹,\s]|Rs\.?/gi, ""));
  return Number.isFinite(n) ? n : NaN;
}

/**
 * Lines pasted from anywhere: one per row, AWB then taxable, GST and total,
 * separated by tabs (from Excel) or commas. A missing total is taxable plus GST; a header
 * row is skipped.
 */
export function parsePastedLines(text: string): { lines: ReadLine[]; errors: string[] } {
  const lines: ReadLine[] = [];
  const errors: string[] = [];
  text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .forEach((row, i) => {
      if (!row) return;
      // Pasted from Excel: tabs, and "1,000.50" keeps its comma. Typed or CSV:
      // commas, with quotes around any amount that has one.
      const cells = (row.includes("\t") ? row.split("\t") : row.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)).map((c) =>
        c.replace(/^"|"$/g, "").trim(),
      );
      const [awb, t, g, tot] = cells;
      const taxable = toAmount(t);
      if (i === 0 && Number.isNaN(taxable)) return; // header
      const gst = g === undefined || g === "" ? 0 : toAmount(g);
      const total = tot === undefined || tot === "" ? round2(taxable + gst) : toAmount(tot);
      if (!awb || [taxable, gst, total].some(Number.isNaN)) {
        errors.push(`Row ${i + 1}: expected AWB, taxable, GST, total`);
        return;
      }
      lines.push({ lineNo: lines.length + 1, awb: awb.trim(), taxable: round2(taxable), gst: round2(gst), total: round2(total) });
    });
  return { lines, errors };
}

export interface SheetMapping {
  awb: string;
  taxable: string;
  /** One or more columns added together (IGST, or CGST and SGST). */
  gst: string[];
  total: string | null;
}

const GUESS = {
  awb: [/^master waybill$/i, /^awb( no\.?| number)?$/i, /waybill/i, /^tracking( no\.?| number)?$/i, /\bawb\b/i],
  taxable: [/^taxable( amount| value)?$/i, /taxable/i, /^sub ?total$/i],
  gst: [/^igst( amount)?$/i, /^cgst( amount)?$/i, /^sgst( amount)?$/i, /^gst( amount)?$/i],
  total: [/^total amount$/i, /^grand total$/i, /^invoice total$/i, /^total$/i],
};

/** A best guess at the mapping from the headers, for the first upload. */
export function guessSheetMapping(headers: readonly string[]): SheetMapping | null {
  const pick = (rules: RegExp[]) => {
    for (const r of rules) {
      const h = headers.find((x) => r.test(x.trim()));
      if (h) return h;
    }
    return null;
  };
  const awb = pick(GUESS.awb);
  const taxable = pick(GUESS.taxable);
  const gst = headers.filter((h) => GUESS.gst.slice(0, 3).some((r) => r.test(h.trim())));
  const gstAny = gst.length ? gst : headers.filter((h) => GUESS.gst[3].test(h.trim()));
  if (!awb || !taxable) return null;
  return { awb, taxable, gst: gstAny, total: pick(GUESS.total) };
}

/** Sheet rows to lines with a mapping. Rows with no AWB are skipped. */
export function linesFromSheet(
  rows: ReadonlyArray<{ sheetRow: number; raw: Record<string, string | number | null> }>,
  m: SheetMapping,
  altHeaders: readonly string[] = [],
): { lines: ReadLine[]; errors: string[] } {
  const lines: ReadLine[] = [];
  const errors: string[] = [];
  for (const r of rows) {
    const awb = String(r.raw[m.awb] ?? "").trim();
    if (!awb) continue;
    const taxable = toAmount(r.raw[m.taxable]);
    const gst = m.gst.reduce((s, h) => s + (toAmount(r.raw[h] ?? 0) || 0), 0);
    const total = m.total ? toAmount(r.raw[m.total]) : taxable + gst;
    if ([taxable, total].some(Number.isNaN)) {
      errors.push(`Row ${r.sheetRow}: an amount could not be read`);
      continue;
    }
    const altKeys = altHeaders
      .map((h) => String(r.raw[h] ?? "").trim())
      .filter((k) => k && k !== awb);
    lines.push({
      lineNo: r.sheetRow,
      awb,
      taxable: round2(taxable),
      gst: round2(gst),
      total: round2(total),
      ...(altKeys.length ? { altKeys } : {}),
    });
  }
  return { lines, errors };
}

// ---------------------------------------------------------------------------
// Settling credit bills
// ---------------------------------------------------------------------------

/**
 * Payments, TDS and credit notes settle the oldest unpaid bills first. Worked
 * out on every read, so a bill's paid state cannot disagree with the payments.
 */
export function settleOldestFirst(
  bills: ReadonlyArray<{ id: string; date: number; total: number; type: BillType }>,
  paidAndWithheld: number,
): Map<string, { paid: number; outstanding: number }> {
  let pool = paidAndWithheld + bills.filter((b) => b.type === "CREDIT_NOTE").reduce((s, b) => s + b.total, 0);
  const out = new Map<string, { paid: number; outstanding: number }>();
  for (const b of [...bills].filter((x) => x.type !== "CREDIT_NOTE").sort((a, c) => a.date - c.date)) {
    const paid = round2(Math.min(b.total, Math.max(0, pool)));
    pool -= paid;
    out.set(b.id, { paid, outstanding: round2(b.total - paid) });
  }
  return out;
}

/** One AWB printed on several rows (freight, fuel, RTO) is one line. */
export function mergeSameAwb(lines: readonly ReadLine[]): ReadLine[] {
  const by = new Map<string, ReadLine>();
  for (const l of lines) {
    const k = normaliseAwb(l.awb);
    const prev = by.get(k);
    if (prev) {
      prev.taxable = round2(prev.taxable + l.taxable);
      prev.gst = round2(prev.gst + l.gst);
      prev.total = round2(prev.total + l.total);
      if (l.altKeys?.length) prev.altKeys = [...new Set([...(prev.altKeys ?? []), ...l.altKeys])];
    } else {
      by.set(k, { ...l, awb: k });
    }
  }
  return [...by.values()];
}
