/**
 * lib/rewards/checkout.ts
 *
 * The review step's money, in one place: gross, coupon, points, net, and what
 * the booking earns (rewardsSystem.md section 10.1).
 *
 * PURE MODULE, browser safe. The review step renders from it and the wizard
 * submits from it, so what is sent is exactly what was shown. The server works
 * all of it out again and refuses the booking if anything differs.
 */

import {
  bestAutoOffer,
  couponBookingBlock,
  couponBookingMessage,
  couponDiscountFor,
  couponLimitMessage,
  destinationIso,
  type CouponBookingFacts,
  type CouponOffer,
} from "./coupons";
import { estimateBookingEarn, type RewardsEstimateContext } from "./estimate";
import { computeRedeemLimits, type RedeemLimits } from "./redeem";

/** What the customer picked on the review step. */
export interface CouponChoice {
  offer: CouponOffer;
  /** The code as typed, for a PUBLIC coupon. */
  code: string | null;
}

export interface CheckoutInput {
  mode: "DOMESTIC" | "INTERNATIONAL";
  consigneeCountry: string | null | undefined;
  service: { price: number; charges?: { name: string; amount: number }[] };
  firstMileCharge: number;
  rewards: RewardsEstimateContext | null;
  markupPercent: number;
  /** A coupon the customer picked or typed. Wins over the auto offer. */
  chosenCoupon: CouponChoice | null;
  /** The customer removed the auto-applied offer. */
  autoDismissed: boolean;
  pointsRequested: number;
}

export interface CheckoutCoupon extends CouponChoice {
  discount: number;
  /** "This code takes off up to ₹500." Null when nothing was limited. */
  note: string | null;
  /** Applied for them, not picked. */
  auto: boolean;
}

export interface Checkout {
  grossTotal: number;
  /** The coupon taking effect, or null. */
  coupon: CheckoutCoupon | null;
  /** A chosen coupon that does not fit this booking, and why. Not applied. */
  couponProblem: { choice: CouponChoice; message: string } | null;
  couponDiscount: number;
  redeemLimits: RedeemLimits | null;
  pointsUsed: number;
  netTotal: number;
  /** What the booking earns, and how much of it a bonus points coupon and a campaign add. Null when rewards are off. */
  earn: { points: number; boostPoints: number; campaignPoints: number } | null;
  /** The org's listed offers, each with why it does not fit this booking (null when it does). */
  offers: { offer: CouponOffer; problem: string | null }[];
}

function boostOf(offer: CouponOffer | null | undefined) {
  return offer?.type === "BONUS_POINTS" ? { multiplier: offer.bonusMultiplier, flatPoints: offer.bonusFlatPoints } : null;
}

export function computeCheckout(input: CheckoutInput): Checkout {
  const { rewards, mode } = input;
  const gst = rewards ? (mode === "DOMESTIC" ? rewards.gstRatePercent.domestic : rewards.gstRatePercent.international) : 0;
  const grossTotal = input.service.price + input.firstMileCharge;
  const quote = { totalWithTax: input.service.price, charges: input.service.charges ?? [] };

  const facts: CouponBookingFacts = {
    mode,
    destinationCountry: mode === "INTERNATIONAL" ? destinationIso(input.consigneeCountry) : null,
    grossTotal,
    markupPercent: input.markupPercent,
    gstRatePercent: gst,
    maxDiscountShareOfMarkup: rewards?.config.redeem.maxDiscountShareOfMarkup,
  };

  // ── Coupon: the one picked, else the best auto offer ────────────────────
  let coupon: CheckoutCoupon | null = null;
  let couponProblem: Checkout["couponProblem"] = null;

  if (rewards?.coupons) {
    if (input.chosenCoupon) {
      const block = couponBookingBlock(input.chosenCoupon.offer, facts);
      if (block) {
        couponProblem = { choice: input.chosenCoupon, message: couponBookingMessage(block, input.chosenCoupon.offer) };
      } else {
        const app = couponDiscountFor(input.chosenCoupon.offer, facts);
        coupon = { ...input.chosenCoupon, discount: app.discount, note: couponLimitMessage(input.chosenCoupon.offer, app), auto: false };
      }
    } else if (!input.autoDismissed) {
      const best = bestAutoOffer(rewards.coupons.offers, facts, (offer) =>
        rewards ? estimateBookingEarn(quote, rewards, mode, { firstMileCharge: input.firstMileCharge, boost: boostOf(offer) }).boostPoints : 0,
      );
      if (best) {
        const app = couponDiscountFor(best, facts);
        coupon = { offer: best, code: null, discount: app.discount, note: couponLimitMessage(best, app), auto: true };
      }
    }
  }
  const couponDiscount = coupon?.discount ?? 0;

  // ── Points, on what the coupon left ─────────────────────────────────────
  const redeemLimits = rewards?.redeem
    ? computeRedeemLimits({
        grossTotal,
        mode,
        availablePoints: rewards.redeem.availablePoints,
        markupPercent: input.markupPercent,
        gstRatePercent: gst,
        couponDiscount,
        config: rewards.config.redeem,
      })
    : null;
  const requested = Math.max(0, Math.floor(input.pointsRequested || 0));
  const pointsUsed = redeemLimits ? Math.min(requested, redeemLimits.maxRedeemable) : 0;

  const earn = rewards
    ? estimateBookingEarn(quote, rewards, mode, {
        firstMileCharge: input.firstMileCharge,
        discountTotal: couponDiscount + pointsUsed,
        boost: boostOf(coupon?.offer),
      })
    : null;

  const offers = (rewards?.coupons?.offers ?? []).map((offer) => {
    const block = couponBookingBlock(offer, facts);
    return { offer, problem: block ? couponBookingMessage(block, offer) : null };
  });

  return {
    grossTotal,
    offers,
    coupon,
    couponProblem,
    couponDiscount,
    redeemLimits,
    pointsUsed,
    netTotal: Math.max(0, Math.round((grossTotal - couponDiscount - pointsUsed) * 100) / 100),
    earn,
  };
}
