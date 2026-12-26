/**
 * lib/rewards/estimate.ts
 *
 * "Earn about ₹X" for a rate card, before anything is booked.
 *
 * PURE MODULE, browser safe. Runs the same reward base and earn maths the
 * booking will, on the quote the customer is looking at. Labelled "about"
 * because coupons and points used at checkout (later phases) lower it.
 */

import { computeRewardBase } from "./base";
import type { RedeemConfig } from "./config";
import type { CouponOffer } from "./coupons";
import { computeEarn, type EarnConfig } from "./earn";

/** The live numbers the booking form needs, so its estimates match the server's. */
export type ClientRewardsConfig = EarnConfig & { redeem: RedeemConfig };

/** What the server tells the booking flow about rewards. Null when they are off. */
export interface RewardsEstimateContext {
  /** The rate before the pay at hub factor, percent: the org's tier rate, or the interim rate. */
  ratePct: number;
  /** The live program numbers (lib/rewards/liveConfig.ts). */
  config: ClientRewardsConfig;
  /**
   * A campaign boosting this org's bookings right now, if any. The server
   * checks it again, including the per-org shipment cap.
   */
  campaign: { id: string; name: string; multiplier: number } | null;
  payAtHub: boolean;
  /** GST percent the invoice will charge, per mode. */
  gstRatePercent: { domestic: number; international: number };
  /**
   * Set when this org can spend points at checkout. The balance is as of page
   * load; the booking transaction checks it again before anything moves.
   */
  redeem: { availablePoints: number } | null;
  /**
   * Set when this org can use coupons. The assigned and auto-applied offers
   * that passed the account checks at page load; a typed code is checked by
   * the server when entered. The booking transaction checks everything again.
   */
  coupons: { offers: CouponOffer[] } | null;
}

export function estimatePointsForQuote(
  quote: { totalWithTax: number; charges: { name: string; amount: number }[] },
  ctx: RewardsEstimateContext,
  mode: "DOMESTIC" | "INTERNATIONAL",
  firstMileCharge = 0,
): number {
  const base = computeRewardBase({
    serviceTotal: quote.totalWithTax,
    charges: quote.charges,
    firstMileCharge,
    gstRatePercent: mode === "DOMESTIC" ? ctx.gstRatePercent.domestic : ctx.gstRatePercent.international,
  });
  return computeEarn({
    rewardBase: base.amount,
    tierRatePct: ctx.ratePct,
    payAtHub: ctx.payAtHub,
    campaignMultiplier: ctx.campaign?.multiplier,
    config: ctx.config,
  }).points;
}

/**
 * What a booking earns once a coupon and points are applied, and how much of
 * that a bonus points coupon added. Same maths as the booking transaction.
 */
export function estimateBookingEarn(
  quote: { totalWithTax: number; charges: { name: string; amount: number }[] },
  ctx: RewardsEstimateContext,
  mode: "DOMESTIC" | "INTERNATIONAL",
  params: {
    firstMileCharge?: number;
    discountTotal?: number;
    boost?: { multiplier?: number | null; flatPoints?: number | null } | null;
  } = {},
): { points: number; boostPoints: number; campaignPoints: number } {
  const base = computeRewardBase({
    serviceTotal: quote.totalWithTax,
    charges: quote.charges,
    firstMileCharge: params.firstMileCharge ?? 0,
    gstRatePercent: mode === "DOMESTIC" ? ctx.gstRatePercent.domestic : ctx.gstRatePercent.international,
    discountTotal: params.discountTotal,
  });
  const earn = computeEarn({
    rewardBase: base.amount,
    tierRatePct: ctx.ratePct,
    payAtHub: ctx.payAtHub,
    boost: params.boost,
    campaignMultiplier: ctx.campaign?.multiplier,
    config: ctx.config,
  });
  return { points: earn.points, boostPoints: earn.boostPoints, campaignPoints: earn.campaignPoints };
}
