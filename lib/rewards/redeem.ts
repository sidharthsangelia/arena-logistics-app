/**
 * lib/rewards/redeem.ts
 *
 * How many points a booking may use, and which batches they come out of
 * (rewardsSystem.md sections 8 and 10).
 *
 * PURE MODULE, browser safe. The review step runs it to pre-fill "Use points",
 * and the booking transaction runs it again on server-read numbers before a
 * single point moves (section 8.2). The client copy is only a preview.
 *
 * ── THE LIMITS, IN ORDER ────────────────────────────────────────────────────
 *   1. The booking must be worth at least the mode's minimum total.
 *   2. Points may pay at most capPct of the booking, after any coupon.
 *   3. The margin guard: coupon plus points may give away at most
 *      maxDiscountShareOfMarkup of the markup Arena earns on the booking.
 *   4. The org's available balance.
 * The smallest of 2, 3 and 4 wins. The balance must have reached minPoints
 * before any of it can be used; after that, any whole number from 1 up to the
 * limit is allowed.
 *
 * Every amount is tax inclusive rupees, the same terms the customer pays in. One
 * point takes one rupee off what they pay.
 * ────────────────────────────────────────────────────────────────────────────
 */

import { REWARDS_CONFIG, type RedeemConfig, type RedeemModeRule } from "./config";

export type RedeemMode = "DOMESTIC" | "INTERNATIONAL";

/** Why no points can be used on this booking. */
export type RedeemBlock = "NO_BALANCE" | "BELOW_MIN_TOTAL" | "TOO_SMALL";

/** Which limit set the maximum. */
export type RedeemLimitedBy = "BALANCE" | "CAP" | "MARGIN";

export interface RedeemLimitInput {
  /** Service plus door pickup, tax inclusive, markup included. */
  grossTotal: number;
  mode: RedeemMode;
  availablePoints: number;
  /** The org markup applied to this booking's prices, percent. */
  markupPercent: number;
  /** GST percent the invoice charges for this mode. */
  gstRatePercent: number;
  /** Coupon taken off first (phase 3), tax inclusive. */
  couponDiscount?: number;
  config?: RedeemConfig;
}

export interface RedeemLimits {
  /** 0 when blocked. */
  maxRedeemable: number;
  blocked: RedeemBlock | null;
  limitedBy: RedeemLimitedBy | null;
  rule: RedeemModeRule;
  minPoints: number;
}

function finite(n: unknown): number {
  const v = typeof n === "number" ? n : Number(n);
  return Number.isFinite(v) ? v : 0;
}

export function redeemRuleFor(mode: RedeemMode, config: RedeemConfig = REWARDS_CONFIG.redeem): RedeemModeRule {
  return mode === "DOMESTIC" ? config.domestic : config.international;
}

/**
 * The most points the margin guard allows, before the coupon is taken out.
 *
 *   preTax       = gross * 100 / (100 + gst)
 *   markupEarned = preTax - preTax / (1 + markup / 100)
 *   maxDiscount  = share * markupEarned, pre tax, then grossed back up
 *
 * Grossed up because points come off the tax inclusive price, so a point is
 * worth 100 / (100 + gst) of a rupee of pre-tax margin.
 */
export function marginGuardRupees(params: {
  grossTotal: number;
  markupPercent: number;
  gstRatePercent: number;
  share: number;
}): number {
  const gross = Math.max(0, finite(params.grossTotal));
  const markup = Math.max(0, finite(params.markupPercent));
  const rate = Math.max(0, finite(params.gstRatePercent));
  const share = Math.min(1, Math.max(0, finite(params.share)));
  if (!(gross > 0) || !(markup > 0) || !(share > 0)) return 0;

  const preTax = (gross * 100) / (100 + rate);
  const markupEarned = preTax - preTax / (1 + markup / 100);
  const maxPreTax = share * markupEarned;
  return Math.floor((maxPreTax * (100 + rate)) / 100);
}

export function computeRedeemLimits(input: RedeemLimitInput): RedeemLimits {
  const config = input.config ?? REWARDS_CONFIG.redeem;
  const rule = redeemRuleFor(input.mode, config);
  const minPoints = config.minPoints;
  const blocked = (b: RedeemBlock, limitedBy: RedeemLimitedBy | null = null): RedeemLimits => ({
    maxRedeemable: 0,
    blocked: b,
    limitedBy,
    rule,
    minPoints,
  });

  const available = Math.max(0, Math.floor(finite(input.availablePoints)));
  const gross = Math.max(0, finite(input.grossTotal));
  const coupon = Math.max(0, finite(input.couponDiscount));

  if (available < minPoints) return blocked("NO_BALANCE", "BALANCE");
  if (gross < rule.minTotal) return blocked("BELOW_MIN_TOTAL");

  const afterCoupon = Math.max(0, gross - coupon);
  const cap = Math.floor((rule.capPct / 100) * afterCoupon);
  const margin = Math.max(
    0,
    marginGuardRupees({
      grossTotal: gross,
      markupPercent: input.markupPercent,
      gstRatePercent: input.gstRatePercent,
      share: config.maxDiscountShareOfMarkup,
    }) - coupon,
  );

  // Ties go to the balance, then the cap: "you have used all your points" is
  // the plainest true sentence when two limits agree.
  let max = available;
  let limitedBy: RedeemLimitedBy = "BALANCE";
  if (cap < max) {
    max = cap;
    limitedBy = "CAP";
  }
  if (margin < max) {
    max = margin;
    limitedBy = "MARGIN";
  }

  if (max < 1) return blocked("TOO_SMALL", limitedBy);
  return { maxRedeemable: max, blocked: null, limitedBy, rule, minPoints };
}

export type RedeemCheck =
  | { ok: true; points: number }
  | { ok: false; reason: "NOT_WHOLE" | "OVER_MAX" | RedeemBlock };

/** Is this exact request allowed under these limits? 0 always is: it means "none". */
export function checkRedemption(requested: number, limits: RedeemLimits): RedeemCheck {
  if (requested === 0) return { ok: true, points: 0 };
  if (!Number.isInteger(requested) || requested < 0) return { ok: false, reason: "NOT_WHOLE" };
  if (limits.blocked) return { ok: false, reason: limits.blocked };
  if (requested > limits.maxRedeemable) return { ok: false, reason: "OVER_MAX" };
  return { ok: true, points: requested };
}

/** One sentence for the customer on why points are limited or unavailable. Null when nothing needs saying. */
export function redeemLimitMessage(limits: RedeemLimits): string | null {
  const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;
  if (limits.blocked === "NO_BALANCE") {
    return `You can start using points once your balance reaches ${inr(limits.minPoints)}.`;
  }
  if (limits.blocked === "BELOW_MIN_TOTAL") {
    return `Points can be used on bookings of ${inr(limits.rule.minTotal)} or more.`;
  }
  if (limits.blocked === "TOO_SMALL") {
    return "This booking is too small to use points on. Your points stay in your balance for the next one.";
  }
  if (limits.limitedBy === "CAP") {
    return `Points can pay up to ${limits.rule.capPct}% of a booking, so ${inr(limits.maxRedeemable)} is the most for this one. The rest stay in your balance.`;
  }
  if (limits.limitedBy === "MARGIN") {
    return `${inr(limits.maxRedeemable)} is the most for this booking. Bigger bookings let you use more, and the rest stay in your balance.`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// FIFO
// ---------------------------------------------------------------------------

export interface SpendableBatch {
  id: string;
  remainingPoints: number;
  expiresAt: Date | null;
  createdAt: Date;
}

/**
 * Which batches to spend, soonest expiry first (section 8.4). A batch with no
 * expiry goes last. Null when the batches cannot cover the amount, which means
 * the cached balance and the batches disagree and the caller must refuse.
 */
export function planFifo(batches: SpendableBatch[], points: number): { batchId: string; points: number }[] | null {
  if (points <= 0) return [];
  const ordered = [...batches]
    .filter((b) => b.remainingPoints > 0)
    .sort((a, b) => {
      const ae = a.expiresAt ? a.expiresAt.getTime() : Number.POSITIVE_INFINITY;
      const be = b.expiresAt ? b.expiresAt.getTime() : Number.POSITIVE_INFINITY;
      if (ae !== be) return ae - be;
      if (a.createdAt.getTime() !== b.createdAt.getTime()) return a.createdAt.getTime() - b.createdAt.getTime();
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });

  const plan: { batchId: string; points: number }[] = [];
  let left = points;
  for (const batch of ordered) {
    if (left <= 0) break;
    const take = Math.min(batch.remainingPoints, left);
    plan.push({ batchId: batch.id, points: take });
    left -= take;
  }
  return left > 0 ? null : plan;
}

/**
 * A refunded batch's new expiry: its own date, or minDays from now if that is
 * later (section 8.5). A customer never loses points because a booking was
 * cancelled.
 */
export function refundExpiry(expiresAt: Date | null, now: Date, minDays: number): Date {
  const floor = new Date(now.getTime() + minDays * 24 * 60 * 60 * 1000);
  if (!expiresAt) return floor;
  return expiresAt.getTime() > floor.getTime() ? expiresAt : floor;
}
