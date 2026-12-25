/**
 * lib/rewards/base.ts
 *
 * The reward base: the freight a booking's points are worked out on
 * (rewardsSystem.md section 4).
 *
 * PURE MODULE. Used at booking (frozen onto Shipment.rewardBaseAmount) and by
 * the rate cards' "Earn about ₹X" estimate, so both always agree.
 *
 * ── HOW IT MIRRORS THE TAX INVOICE ──────────────────────────────────────────
 * Customer prices are tax inclusive, and the invoice (lib/invoices/tax/money.ts)
 * derives each line's pre-tax value like this:
 *
 *   1. drop the vendor's own tax lines,
 *   2. add door pickup as its own component,
 *   3. scale every component so they sum to the pre-tax total, which is
 *      total * 100 / (100 + GST rate).
 *
 * The base is the freight and door pickup components after that same scaling.
 * So the points on a booking are always the earn rate times the freight lines
 * printed on its invoice, give or take rounding, and a customer comparing the
 * two finds they match.
 *
 * Excluded: fuel, GST, cash on delivery fees, and every other surcharge. The
 * COD goods value is never part of the price at all, so it cannot leak in.
 * ────────────────────────────────────────────────────────────────────────────
 */

import { classifyCharge, type ChargeClass } from "./classify";

export interface RewardBaseCharge {
  name: string;
  amount: number;
}

export interface RewardBaseInput {
  /** Tax-inclusive price of the main service, markup included (quotedTotal). */
  serviceTotal: number;
  /** The service's charge lines, markup included, as in chargesSnapshot.charges. */
  charges: RewardBaseCharge[];
  /** Tax-inclusive door pickup charge, 0 when not opted in. */
  firstMileCharge: number;
  /** GST percent the invoice will apply (taxTreatmentFor(mode).ratePercent). */
  gstRatePercent: number;
  /**
   * Coupon plus points, tax inclusive (phase 2). The base shrinks by the same
   * share of the gross total, so points are earned on what was actually paid.
   */
  discountTotal?: number;
}

export interface RewardBase {
  /** Rupees, 2dp. */
  amount: number;
  /**
   * True when no line read as freight, so everything that is not fuel, tax or
   * COD was counted instead (section 4.3). The caller logs a Sentry breadcrumb.
   */
  usedFallback: boolean;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function finite(n: unknown): number {
  const v = typeof n === "number" ? n : Number(n);
  return Number.isFinite(v) ? v : 0;
}

const NEVER_FREIGHT: ReadonlySet<ChargeClass> = new Set(["TAX", "FUEL", "COD"]);

export function computeRewardBase(input: RewardBaseInput): RewardBase {
  const serviceTotal = Math.max(0, finite(input.serviceTotal));
  const firstMile = Math.max(0, finite(input.firstMileCharge));
  const gross = serviceTotal + firstMile;
  if (!(gross > 0)) return { amount: 0, usedFallback: false };

  const rate = Math.max(0, finite(input.gstRatePercent));
  const preTaxTotal = (gross * 100) / (100 + rate);

  // Step 1: the invoice's components, vendor tax out, non-positive lines out.
  const lines = (input.charges ?? [])
    .map((c) => ({ amount: finite(c.amount), cls: classifyCharge(c.name) }))
    .filter((l) => l.cls !== "TAX" && l.amount > 0);

  const componentsSum = lines.reduce((sum, l) => sum + l.amount, 0) + firstMile;

  // No usable breakdown at all: the invoice prints one line carrying the whole
  // total, and that line is the service, so it is all base.
  if (!(componentsSum > 0)) {
    return {
      amount: applyDiscount(round2(preTaxTotal), input.discountTotal, gross),
      usedFallback: lines.length === 0 && firstMile === 0,
    };
  }

  const hasFreight = lines.some((l) => l.cls === "FREIGHT");
  const freightSum = lines
    .filter((l) => (hasFreight ? l.cls === "FREIGHT" : !NEVER_FREIGHT.has(l.cls)))
    .reduce((sum, l) => sum + l.amount, 0);

  // Steps 2 and 3: door pickup is base, then scale to the pre-tax total.
  const base = ((freightSum + firstMile) / componentsSum) * preTaxTotal;

  return {
    amount: applyDiscount(round2(base), input.discountTotal, gross),
    usedFallback: !hasFreight && lines.length > 0,
  };
}

function applyDiscount(base: number, discountTotal: number | undefined, gross: number): number {
  const discount = Math.max(0, finite(discountTotal));
  if (!(discount > 0)) return base;
  const share = Math.min(1, discount / gross);
  return round2(base * (1 - share));
}
