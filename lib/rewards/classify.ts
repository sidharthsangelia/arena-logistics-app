/**
 * lib/rewards/classify.ts
 *
 * Sorts a vendor charge line into FREIGHT, FUEL, TAX, COD or OTHER, so the
 * reward base can count freight and nothing else (rewardsSystem.md 4.3).
 *
 * PURE MODULE, and deliberately free of Prisma imports: the rate cards run it in
 * the browser for "Earn about ₹X".
 *
 * What each live vendor sends today (after lib/rate-adapters):
 *   Shipmozo intl and domestic  "FREIGHT", overhead names, "GST"
 *   Aramex                      "FREIGHT", "TAX"
 *   ShipGlobal                  "FREIGHT", "OTHER CHARGES", "GST"
 *   SpeedoPost                  "Freight", "Fuel surcharge", "Fuel", "COD collection", ...
 *   Delipack                    "Freight", "Fuel surcharge", "Fuel hike", "COD charge", ...
 *   sKart                       its own charge_name strings, passed through
 *
 * Anything unrecognised is OTHER. When a booking has no FREIGHT line at all
 * (an sKart name we have not seen, say), lib/rewards/base.ts falls back to
 * counting every line that is not fuel, tax or COD, and reports that it did.
 *
 * Phase 5 adds admin-editable keyword rules on top of these.
 */

export type ChargeClass = "FREIGHT" | "FUEL" | "TAX" | "COD" | "OTHER";

/** Same rule as isVendorTaxLine in lib/invoices/tax/money.ts, kept in step. */
const TAX_PATTERN = /^(gst|igst|cgst|sgst|tax|vat|service tax)\b/;

const FREIGHT_NAMES = new Set([
  "freight",
  "freight charge",
  "freight charges",
  "base freight",
  "base freight charge",
  "base freight charges",
  "air freight",
  "air freight charges",
  "surface freight",
  "shipping",
  "shipping charges",
  "forward charges",
  "logistic fee",
  "logistic charges",
]);

export function normaliseChargeName(name: string | null | undefined): string {
  return (name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function classifyCharge(name: string | null | undefined): ChargeClass {
  const n = normaliseChargeName(name);
  if (!n) return "OTHER";
  if (TAX_PATTERN.test(n)) return "TAX";
  if (/^cod\b/.test(n) || n.includes("cash on delivery")) return "COD";
  if (/\bfuel\b/.test(n) || n === "fsc") return "FUEL";
  if (FREIGHT_NAMES.has(n)) return "FREIGHT";
  return "OTHER";
}
