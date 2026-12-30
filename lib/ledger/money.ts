/**
 * lib/ledger/money.ts
 *
 * The arithmetic behind every margin figure in the ledger. PURE MODULE: no
 * prisma, no secrets, so the booking action, the backfill script, the ledger
 * queries and the tests all use the exact same maths.
 *
 * ── THE ONE RULE ────────────────────────────────────────────────────────────
 * Margin is worked out WITHOUT GST on both sides. What the customer paid is
 * tax inclusive (lib/invoices/tax/config.ts), so revenue is the taxable value;
 * what the vendor charges us is tax inclusive too, so cost is its taxable
 * value. GST charged and GST paid are reported separately, never as margin.
 * ────────────────────────────────────────────────────────────────────────────
 */

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/** The taxable part of a tax inclusive amount. */
export function exGst(grossInclGst: number, gstRatePercent: number): number {
  if (!Number.isFinite(grossInclGst)) return 0;
  const rate = Number.isFinite(gstRatePercent) && gstRatePercent > 0 ? gstRatePercent : 0;
  return round2((grossInclGst * 100) / (100 + rate));
}

/**
 * What the vendor was going to charge us, ex GST, for a price the customer
 * was quoted (tax inclusive, markup already applied).
 *
 * Exact while markup is Mode A in lib/pricing/markup.ts: every figure on the
 * vendor quote is multiplied by (1 + markup), so dividing it back out returns
 * the vendor's own tax inclusive total. The vendor's GST is then taken off at
 * the same rate we charge, which is how the vendors bill us today.
 *
 * Returns null when the markup is unknown (very old rows), because a cost of 0
 * would show those bookings as pure profit.
 */
export function estimateVendorCostExGst(
  sellPriceInclGst: number,
  markupPercent: number | null | undefined,
  gstRatePercent: number,
): number | null {
  if (!Number.isFinite(sellPriceInclGst) || sellPriceInclGst <= 0) return 0;
  if (markupPercent == null || !Number.isFinite(Number(markupPercent))) return null;
  const pct = Math.max(0, Number(markupPercent));
  const vendorInclGst = sellPriceInclGst / (1 + pct / 100);
  return exGst(vendorInclGst, gstRatePercent);
}

/** Margin as a share of revenue, or null when there is no revenue to divide by. */
export function marginPercent(margin: number, revenue: number): number | null {
  if (!(Math.abs(revenue) > 0)) return null;
  return round2((margin / revenue) * 100);
}
