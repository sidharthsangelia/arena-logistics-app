/**
 * utils/rewards.test.ts
 *
 * The rewards engine's pure maths: charge classification, the reward base,
 * the earn formula, vesting decisions, dates and milestones. Points are a
 * liability on Arena's books, so a rounding or classification slip here is
 * money, not cosmetics.
 *
 * Run: node --import tsx --test "utils/*.test.ts"
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { classifyCharge } from "@/lib/rewards/classify";
import {
  bestAutoOffer,
  couponAccountBlock,
  couponBookingBlock,
  couponDiscountFor,
  destinationIso,
  isValidCouponCode,
  normaliseCouponCode,
  parseCouponForm,
  validateCouponDraft,
  EMPTY_COUPON_FORM,
  type CouponOffer,
  type CouponRule,
} from "@/lib/rewards/coupons";
import { computeCheckout } from "@/lib/rewards/checkout";
import { computeRewardBase } from "@/lib/rewards/base";
import {
  checkRedemption,
  computeRedeemLimits,
  marginGuardRupees,
  planFifo,
  refundExpiry,
} from "@/lib/rewards/redeem";
import {
  addMonths,
  anniversaryYearDue,
  computeEarn,
  desiredEarnState,
  milestonesDue,
  nextMilestone,
  pendingReason,
} from "@/lib/rewards/earn";
import { estimatePointsForQuote } from "@/lib/rewards/estimate";
import { identityHash, orgIdentityHashes, panFromGstin } from "@/lib/rewards/identity";
import { REWARDS_CONFIG } from "@/lib/rewards/config";

describe("classifyCharge", () => {
  it("reads every live vendor's freight line as freight", () => {
    for (const name of ["FREIGHT", "Freight", "Freight charges", "base freight", "Logistic fee"]) {
      assert.equal(classifyCharge(name), "FREIGHT", name);
    }
  });

  it("keeps tax, fuel and COD out of freight", () => {
    assert.equal(classifyCharge("GST"), "TAX");
    assert.equal(classifyCharge("TAX"), "TAX");
    assert.equal(classifyCharge("IGST 18%"), "TAX");
    assert.equal(classifyCharge("Fuel surcharge"), "FUEL");
    assert.equal(classifyCharge("Fuel hike"), "FUEL");
    assert.equal(classifyCharge("FSC"), "FUEL");
    assert.equal(classifyCharge("COD charge"), "COD");
    assert.equal(classifyCharge("COD collection"), "COD");
  });

  it("treats everything else as other", () => {
    for (const name of ["Overhead charges", "OTHER CHARGES", "Handling", "First-mile charge", "Markup", "", null]) {
      assert.equal(classifyCharge(name as string), "OTHER", String(name));
    }
  });
});

describe("computeRewardBase", () => {
  it("is the pre-tax freight share, the way the invoice prints it", () => {
    // 1,180 incl. 18% GST is 1,000 pre-tax. Freight is 800 of 1,000 non-tax.
    const base = computeRewardBase({
      serviceTotal: 1180,
      charges: [
        { name: "FREIGHT", amount: 800 },
        { name: "Fuel surcharge", amount: 200 },
        { name: "GST", amount: 180 },
      ],
      firstMileCharge: 0,
      gstRatePercent: 18,
    });
    assert.deepEqual(base, { amount: 800, usedFallback: false });
  });

  it("counts door pickup as base", () => {
    // Service 1,180 + pickup 118 = 1,298 gross, 1,100 pre-tax.
    // Components: freight 1,000 + pickup 118 of 1,118. Base = 1,118/1,118 * 1,100.
    const base = computeRewardBase({
      serviceTotal: 1180,
      charges: [{ name: "FREIGHT", amount: 1000 }, { name: "GST", amount: 180 }],
      firstMileCharge: 118,
      gstRatePercent: 18,
    });
    assert.equal(base.amount, 1100);
  });

  it("falls back to everything but fuel, tax and COD when no line reads as freight", () => {
    const base = computeRewardBase({
      serviceTotal: 1180,
      charges: [
        { name: "Basic charge", amount: 700 },
        { name: "Fuel", amount: 100 },
        { name: "COD fee", amount: 200 },
      ],
      firstMileCharge: 0,
      gstRatePercent: 18,
    });
    assert.equal(base.usedFallback, true);
    assert.equal(base.amount, 700);
  });

  it("treats a snapshot with no lines as all service", () => {
    const base = computeRewardBase({ serviceTotal: 1180, charges: [], firstMileCharge: 0, gstRatePercent: 18 });
    assert.deepEqual(base, { amount: 1000, usedFallback: true });
  });

  it("shrinks by the discount share of the gross total", () => {
    const base = computeRewardBase({
      serviceTotal: 1180,
      charges: [{ name: "FREIGHT", amount: 1000 }],
      firstMileCharge: 0,
      gstRatePercent: 18,
      discountTotal: 118,
    });
    assert.equal(base.amount, 900);
  });

  it("never goes negative or NaN on junk input", () => {
    const base = computeRewardBase({
      serviceTotal: Number.NaN,
      charges: [{ name: "FREIGHT", amount: Number.NaN }],
      firstMileCharge: -5,
      gstRatePercent: 18,
    });
    assert.deepEqual(base, { amount: 0, usedFallback: false });
  });
});

describe("computeEarn", () => {
  it("matches the PRD worked examples at 1% and 2%", () => {
    assert.equal(computeEarn({ rewardBase: 10800, tierRatePct: 1, payAtHub: false }).points, 108);
    assert.equal(computeEarn({ rewardBase: 10800, tierRatePct: 2, payAtHub: false }).points, 216);
    assert.equal(computeEarn({ rewardBase: 10800, tierRatePct: 2, payAtHub: true }).points, 173);
  });

  it("applies the pay at hub factor and records it", () => {
    const earn = computeEarn({ rewardBase: 1000, tierRatePct: 1, payAtHub: true });
    assert.deepEqual(earn, { points: 8, ratePct: 0.8, paymentFactor: 0.8, boostPoints: 0, campaignPoints: 0 });
  });

  it("caps the rate and the points per shipment", () => {
    assert.equal(computeEarn({ rewardBase: 1000, tierRatePct: 9, payAtHub: false }).ratePct, REWARDS_CONFIG.maxEarnPct);
    assert.equal(
      computeEarn({ rewardBase: 600000, tierRatePct: 2.5, payAtHub: false }).points,
      REWARDS_CONFIG.maxPointsPerShipment,
    );
  });
});

describe("desiredEarnState", () => {
  const prepaid = { paymentDeferred: false, paymentCollectionStatus: "NOT_REQUIRED" };
  const hub = { paymentDeferred: true };

  it("vests prepaid bookings on delivery", () => {
    assert.equal(desiredEarnState({ ...prepaid, status: "IN_TRANSIT" }), "PENDING");
    assert.equal(desiredEarnState({ ...prepaid, status: "DELIVERED" }), "AVAILABLE");
  });

  it("vests pay at hub only when delivered and fully paid", () => {
    assert.equal(desiredEarnState({ ...hub, status: "DELIVERED", paymentCollectionStatus: "PART_PAID" }), "PENDING");
    assert.equal(desiredEarnState({ ...hub, status: "IN_TRANSIT", paymentCollectionStatus: "COLLECTED" }), "PENDING");
    assert.equal(desiredEarnState({ ...hub, status: "DELIVERED", paymentCollectionStatus: "COLLECTED" }), "AVAILABLE");
  });

  it("voids on cancellation and on write-off", () => {
    assert.equal(desiredEarnState({ ...prepaid, status: "CANCELLED" }), "VOIDED");
    assert.equal(desiredEarnState({ ...hub, status: "DELIVERED", paymentCollectionStatus: "WRITTEN_OFF" }), "VOIDED");
  });

  it("explains pending in plain words", () => {
    assert.equal(pendingReason({ ...prepaid, status: "BOOKED" }), "Unlocks when this shipment is delivered");
    assert.equal(
      pendingReason({ ...hub, status: "DELIVERED", paymentCollectionStatus: "PENDING" }),
      "Unlocks when this shipment is paid",
    );
  });
});

describe("dates", () => {
  it("adds months and clamps to month end", () => {
    assert.equal(addMonths(new Date("2026-01-31T10:00:00Z"), 1).toISOString(), "2026-02-28T10:00:00.000Z");
    assert.equal(addMonths(new Date("2026-03-15T00:00:00Z"), 12).toISOString(), "2027-03-15T00:00:00.000Z");
  });

  it("finds the anniversary in IST", () => {
    // 20:00 UTC on 9 Jan is 01:30 IST on 10 Jan.
    const first = new Date("2026-01-09T20:00:00Z");
    assert.equal(anniversaryYearDue(first, new Date("2027-01-10T06:00:00Z")), 2027);
    assert.equal(anniversaryYearDue(first, new Date("2027-01-09T06:00:00Z")), null);
    assert.equal(anniversaryYearDue(first, new Date("2026-01-10T06:00:00Z")), null);
  });

  it("celebrates a 29 Feb first delivery on 28 Feb in other years", () => {
    const first = new Date("2028-02-29T06:00:00Z");
    assert.equal(anniversaryYearDue(first, new Date("2029-02-28T06:00:00Z")), 2029);
    assert.equal(anniversaryYearDue(first, new Date("2032-02-29T06:00:00Z")), 2032);
  });
});

describe("milestones", () => {
  it("pays milestones reached after launch, once", () => {
    const due = milestonesDue({ deliveredCount: 26, deliveredBeforeLaunch: 0, alreadyAwarded: new Set([10]) });
    assert.deepEqual(due.map((m) => m.threshold), [25]);
  });

  it("does not pay milestones already behind the org at launch", () => {
    const due = milestonesDue({ deliveredCount: 51, deliveredBeforeLaunch: 30, alreadyAwarded: new Set() });
    assert.deepEqual(due.map((m) => m.threshold), [50]);
  });

  it("knows the next milestone", () => {
    assert.equal(nextMilestone(0)?.threshold, 10);
    assert.equal(nextMilestone(10)?.threshold, 25);
    assert.equal(nextMilestone(250), null);
  });
});

describe("estimatePointsForQuote", () => {
  it("agrees with the booking maths", () => {
    const ctx = { ratePct: 1, config: REWARDS_CONFIG, campaign: null, payAtHub: false, gstRatePercent: { domestic: 18, international: 18 }, redeem: null, coupons: null };
    const quote = { totalWithTax: 11800, charges: [{ name: "FREIGHT", amount: 10000 }, { name: "GST", amount: 1800 }] };
    assert.equal(estimatePointsForQuote(quote, ctx, "INTERNATIONAL"), 100);
  });
});

describe("identity", () => {
  const secret = "test-pepper";

  it("takes the PAN out of a GSTIN", () => {
    assert.equal(panFromGstin("07ABCDE1234F1Z5"), "ABCDE1234F");
    assert.equal(panFromGstin("short"), null);
  });

  it("dedupes a typed PAN and the GSTIN's PAN", () => {
    const hashes = orgIdentityHashes({ panNumber: "abcde1234f", gstin: "07ABCDE1234F1Z5" }, secret);
    assert.deepEqual(hashes, [identityHash("PAN", "ABCDE1234F", secret)]);
  });

  it("returns nothing without valid ID numbers, and never the raw value", () => {
    assert.deepEqual(orgIdentityHashes({ panNumber: "nope", aadhaar: "1234" }, secret), []);
    const [hash] = orgIdentityHashes({ aadhaar: "1234 5678 9012" }, secret);
    assert.ok(hash && !hash.includes("123456789012"));
  });
});

// ---------------------------------------------------------------------------
// Redemption (phase 2)
// ---------------------------------------------------------------------------

describe("computeRedeemLimits", () => {
  const base = { mode: "DOMESTIC" as const, markupPercent: 23, gstRatePercent: 18 };

  it("blocks below the mode's minimum total", () => {
    const l = computeRedeemLimits({ ...base, grossTotal: 299, availablePoints: 1000 });
    assert.equal(l.blocked, "BELOW_MIN_TOTAL");
    assert.equal(l.maxRedeemable, 0);
    const intl = computeRedeemLimits({ ...base, mode: "INTERNATIONAL", grossTotal: 1999, availablePoints: 1000 });
    assert.equal(intl.blocked, "BELOW_MIN_TOTAL");
  });

  it("blocks when the balance is under the minimum redemption", () => {
    assert.equal(computeRedeemLimits({ ...base, grossTotal: 5000, availablePoints: 49 }).blocked, "NO_BALANCE");
  });

  it("is limited by the balance when it is the smallest", () => {
    const l = computeRedeemLimits({ ...base, grossTotal: 10000, availablePoints: 120 });
    assert.equal(l.maxRedeemable, 120);
    assert.equal(l.limitedBy, "BALANCE");
  });

  it("applies the margin guard before the 20% cap at standard markup", () => {
    // 23% markup: half the margin is about 9.35% of the price, under the 20% cap.
    const l = computeRedeemLimits({ ...base, grossTotal: 10000, availablePoints: 100000 });
    assert.equal(l.limitedBy, "MARGIN");
    assert.equal(l.maxRedeemable, marginGuardRupees({ grossTotal: 10000, markupPercent: 23, gstRatePercent: 18, share: 0.5 }));
    assert.ok(l.maxRedeemable < 2000 && l.maxRedeemable > 900);
  });

  it("hits the cap when the markup is large", () => {
    const l = computeRedeemLimits({ ...base, markupPercent: 200, grossTotal: 10000, availablePoints: 100000 });
    assert.equal(l.limitedBy, "CAP");
    assert.equal(l.maxRedeemable, 2000);
  });

  it("lets a small booking use what the margin guard allows, under 50", () => {
    // The case that was blocked: ₹377 domestic, 15% markup, ₹102 balance.
    const l = computeRedeemLimits({ ...base, markupPercent: 15, grossTotal: 377, availablePoints: 102 });
    assert.equal(l.blocked, null);
    assert.equal(l.limitedBy, "MARGIN");
    assert.equal(l.maxRedeemable, 24);
  });

  it("allows nothing with no markup", () => {
    const l = computeRedeemLimits({ ...base, markupPercent: 0, grossTotal: 10000, availablePoints: 1000 });
    assert.equal(l.blocked, "TOO_SMALL");
  });

  it("takes the coupon out of both the cap and the margin room", () => {
    const without = computeRedeemLimits({ ...base, grossTotal: 10000, availablePoints: 100000 });
    const withCoupon = computeRedeemLimits({ ...base, grossTotal: 10000, availablePoints: 100000, couponDiscount: 300 });
    assert.equal(withCoupon.maxRedeemable, without.maxRedeemable - 300);
  });
});

describe("checkRedemption", () => {
  const limits = computeRedeemLimits({ mode: "DOMESTIC", markupPercent: 23, gstRatePercent: 18, grossTotal: 10000, availablePoints: 500 });
  it("accepts zero, a whole number in range, and refuses the rest", () => {
    assert.deepEqual(checkRedemption(0, limits), { ok: true, points: 0 });
    assert.deepEqual(checkRedemption(300, limits), { ok: true, points: 300 });
    assert.deepEqual(checkRedemption(1, limits), { ok: true, points: 1 });
    assert.deepEqual(checkRedemption(501, limits), { ok: false, reason: "OVER_MAX" });
    assert.deepEqual(checkRedemption(10.5, limits), { ok: false, reason: "NOT_WHOLE" });
    assert.deepEqual(checkRedemption(-5, limits), { ok: false, reason: "NOT_WHOLE" });
  });
});

describe("planFifo", () => {
  const d = (s: string) => new Date(s);
  const batches = [
    { id: "late", remainingPoints: 300, expiresAt: d("2028-06-01"), createdAt: d("2027-06-01") },
    { id: "never", remainingPoints: 500, expiresAt: null, createdAt: d("2027-01-01") },
    { id: "soon", remainingPoints: 100, expiresAt: d("2027-08-01"), createdAt: d("2026-08-01") },
  ];

  it("spends the soonest expiry first and no-expiry last", () => {
    assert.deepEqual(planFifo(batches, 350), [
      { batchId: "soon", points: 100 },
      { batchId: "late", points: 250 },
    ]);
    assert.deepEqual(planFifo(batches, 900)?.map((s) => s.batchId), ["soon", "late", "never"]);
  });

  it("returns null when the batches cannot cover it", () => {
    assert.equal(planFifo(batches, 901), null);
  });
});

describe("refundExpiry", () => {
  const now = new Date("2027-03-01T00:00:00Z");
  it("keeps a far expiry and lifts a near or past one to the floor", () => {
    const far = new Date("2027-12-01T00:00:00Z");
    assert.equal(refundExpiry(far, now, 30).getTime(), far.getTime());
    const floor = now.getTime() + 30 * 86400000;
    assert.equal(refundExpiry(new Date("2027-03-05T00:00:00Z"), now, 30).getTime(), floor);
    assert.equal(refundExpiry(new Date("2026-01-01T00:00:00Z"), now, 30).getTime(), floor);
    assert.equal(refundExpiry(null, now, 30).getTime(), floor);
  });
});

// ---------------------------------------------------------------------------
// Coupons (phase 3)
// ---------------------------------------------------------------------------

const offer = (over: Partial<CouponOffer> = {}): CouponOffer => ({
  id: "c1",
  code: "DIWALI10",
  title: "Diwali 10% off",
  kind: "PUBLIC",
  type: "PERCENT_OFF",
  percentOff: 10,
  maxDiscountRupees: 500,
  bonusMultiplier: null,
  bonusFlatPoints: null,
  mode: null,
  countries: [],
  minGrossTotal: null,
  validTo: null,
  ...over,
});

const rule = (over: Partial<CouponRule> = {}): CouponRule => ({
  ...offer(),
  audience: "ALL",
  newOrgsOnly: false,
  firstBookingOnly: false,
  validFrom: null,
  validToDate: null,
  maxRedemptions: null,
  maxPerOrg: null,
  redemptionCount: 0,
  isActive: true,
  ...over,
});

const facts = { isBusinessAssociate: false, assigned: false, hasDelivered: false, hasBooking: false, orgUses: 0 };
// 23% markup, 18% GST: half the markup on 11,800 is 1,103 (tax inclusive).
const booking = { mode: "INTERNATIONAL" as const, destinationCountry: "US", grossTotal: 11800, markupPercent: 23, gstRatePercent: 18 };

describe("coupon codes", () => {
  it("normalises case, spaces and dashes", () => {
    assert.equal(normaliseCouponCode(" diwali-10 "), "DIWALI10");
    assert.ok(isValidCouponCode("DIWALI10"));
    assert.ok(!isValidCouponCode("AB1"));
    assert.ok(!isValidCouponCode("DIWALI_10"));
  });

  it("reads a country name or code as ISO", () => {
    assert.equal(destinationIso("us"), "US");
    assert.equal(destinationIso(""), null);
  });
});

describe("couponDiscountFor", () => {
  it("takes the percent of the gross, capped at the rupee maximum", () => {
    assert.deepEqual(couponDiscountFor(offer({ percentOff: 5 }), { ...booking, grossTotal: 3000 }), { discount: 150, limitedBy: null });
    assert.deepEqual(couponDiscountFor(offer(), booking), { discount: 500, limitedBy: "MAX" });
  });

  it("never passes the margin guard", () => {
    const big = offer({ percentOff: 50, maxDiscountRupees: 100000 });
    const app = couponDiscountFor(big, booking);
    assert.equal(app.limitedBy, "MARGIN");
    assert.equal(app.discount, marginGuardRupees({ grossTotal: 11800, markupPercent: 23, gstRatePercent: 18, share: 0.5 }));
  });

  it("gives nothing off for a bonus points coupon", () => {
    assert.equal(couponDiscountFor(offer({ type: "BONUS_POINTS", percentOff: null, bonusMultiplier: 2 }), booking).discount, 0);
  });
});

describe("coupon checks", () => {
  const now = new Date("2027-01-10T00:00:00Z");

  it("blocks on dates, limits, audience and history", () => {
    assert.equal(couponAccountBlock(rule({ isActive: false }), facts, now), "INACTIVE");
    assert.equal(couponAccountBlock(rule({ validFrom: new Date("2027-02-01") }), facts, now), "NOT_STARTED");
    assert.equal(couponAccountBlock(rule({ validToDate: new Date("2027-01-01") }), facts, now), "EXPIRED");
    assert.equal(couponAccountBlock(rule({ maxRedemptions: 5, redemptionCount: 5 }), facts, now), "USED_UP");
    assert.equal(couponAccountBlock(rule({ kind: "ASSIGNED" }), facts, now), "NOT_FOR_ACCOUNT");
    assert.equal(couponAccountBlock(rule({ kind: "ASSIGNED" }), { ...facts, assigned: true }, now), null);
    assert.equal(couponAccountBlock(rule({ audience: "BA" }), facts, now), "NOT_FOR_ACCOUNT");
    assert.equal(couponAccountBlock(rule({ maxPerOrg: 1 }), { ...facts, orgUses: 1 }, now), "ORG_LIMIT");
    assert.equal(couponAccountBlock(rule({ newOrgsOnly: true }), { ...facts, hasDelivered: true }, now), "NEW_ORGS_ONLY");
    assert.equal(couponAccountBlock(rule({ firstBookingOnly: true }), { ...facts, hasBooking: true }, now), "FIRST_BOOKING_ONLY");
    assert.equal(couponAccountBlock(rule(), facts, now), null);
  });

  it("checks mode, destination and minimum total against the booking", () => {
    assert.equal(couponBookingBlock(offer({ mode: "DOMESTIC" }), booking), "WRONG_MODE");
    assert.equal(couponBookingBlock(offer({ countries: ["AE"] }), booking), "WRONG_DESTINATION");
    assert.equal(couponBookingBlock(offer({ countries: ["US"] }), booking), null);
    assert.equal(couponBookingBlock(offer({ minGrossTotal: 20000 }), booking), "BELOW_MIN_TOTAL");
    assert.equal(couponBookingBlock(offer(), { ...booking, markupPercent: 0 }), "NOTHING_OFF");
  });
});

describe("bestAutoOffer", () => {
  it("picks the offer worth the most on this booking", () => {
    const a = offer({ id: "a", kind: "AUTO", code: null, percentOff: 5, maxDiscountRupees: 1000 }); // 590
    const b = offer({ id: "b", kind: "AUTO", code: null, percentOff: 10, maxDiscountRupees: 300 }); // 300
    const c = offer({ id: "c", kind: "AUTO", code: null, type: "BONUS_POINTS", percentOff: null, bonusFlatPoints: 700 });
    assert.equal(bestAutoOffer([a, b], booking, () => 0)?.id, "a");
    assert.equal(bestAutoOffer([a, b, c], booking, (o) => o.bonusFlatPoints ?? 0)?.id, "c");
    assert.equal(bestAutoOffer([offer()], booking, () => 0), null); // PUBLIC is never auto-applied
  });
});

describe("computeEarn boost", () => {
  it("multiplies past the everyday ceiling up to campaignMaxPct, and adds flat points", () => {
    const doubled = computeEarn({ rewardBase: 10000, tierRatePct: 1, payAtHub: false, boost: { multiplier: 2 } });
    assert.equal(doubled.points, 200);
    assert.equal(doubled.boostPoints, 100);
    const capped = computeEarn({ rewardBase: 10000, tierRatePct: 2.5, payAtHub: false, boost: { multiplier: 5 } });
    assert.equal(capped.ratePct, REWARDS_CONFIG.campaignMaxPct);
    const flat = computeEarn({ rewardBase: 10000, tierRatePct: 1, payAtHub: false, boost: { flatPoints: 300 } });
    assert.equal(flat.points, 400);
    assert.equal(flat.boostPoints, 300);
    assert.equal(computeEarn({ rewardBase: 10000, tierRatePct: 1, payAtHub: false }).boostPoints, 0);
  });
});

describe("computeCheckout", () => {
  const ctx = {
    ratePct: 1,
    payAtHub: false,
    config: REWARDS_CONFIG,
    campaign: null,
    gstRatePercent: { domestic: 18, international: 18 },
    redeem: { availablePoints: 5000 },
    coupons: { offers: [] as CouponOffer[] },
  };
  const base = {
    mode: "INTERNATIONAL" as const,
    consigneeCountry: "US",
    service: { price: 11800, charges: [{ name: "FREIGHT", amount: 10000 }, { name: "GST", amount: 1800 }] },
    firstMileCharge: 0,
    rewards: ctx,
    markupPercent: 23,
    autoDismissed: false,
    pointsRequested: 100000,
  };

  it("takes the coupon first and trims points to what the margin guard leaves", () => {
    const out = computeCheckout({ ...base, chosenCoupon: { offer: offer(), code: "DIWALI10" } });
    const margin = marginGuardRupees({ grossTotal: 11800, markupPercent: 23, gstRatePercent: 18, share: 0.5 });
    assert.equal(out.couponDiscount, 500);
    assert.equal(out.pointsUsed, margin - 500);
    assert.equal(out.netTotal, 11800 - margin);
  });

  it("applies the auto offer unless dismissed, and a chosen one that does not fit is not applied", () => {
    const auto = offer({ id: "auto", kind: "AUTO", code: null });
    const withAuto = { ...base, rewards: { ...ctx, coupons: { offers: [auto] } }, pointsRequested: 0, chosenCoupon: null };
    assert.equal(computeCheckout(withAuto).coupon?.offer.id, "auto");
    assert.equal(computeCheckout({ ...withAuto, autoDismissed: true }).coupon, null);
    const misfit = computeCheckout({ ...withAuto, chosenCoupon: { offer: offer({ mode: "DOMESTIC" }), code: "X" } });
    assert.equal(misfit.coupon, null);
    assert.ok(misfit.couponProblem);
  });
});

describe("validateCouponDraft", () => {
  it("accepts the default form with a title and code, and enforces the bounds", () => {
    const ok = parseCouponForm({ ...EMPTY_COUPON_FORM, title: "Diwali", code: "diwali10" });
    assert.deepEqual(validateCouponDraft(ok), {});
    const bad = parseCouponForm({ ...EMPTY_COUPON_FORM, title: "", code: "", percentOff: "80" });
    const e = validateCouponDraft(bad);
    assert.ok(e.title && e.code && e.percentOff);
    const bonus = parseCouponForm({ ...EMPTY_COUPON_FORM, title: "x", code: "BONUS1", type: "BONUS_POINTS" });
    assert.ok(validateCouponDraft(bonus).bonusMultiplier);
  });
});

// ---------------------------------------------------------------------------
// Phases 4 to 6: score, tiers, campaigns, top-up bonus, the settings schema
// ---------------------------------------------------------------------------

import { applyTierRules, computeScore, istMonth, runDateAfter, tierForScore } from "@/lib/rewards/score";
import { bestCampaign, campaignState, parseCampaignForm, topUpBonusFor, EMPTY_CAMPAIGN_FORM, type CampaignOffer } from "@/lib/rewards/campaigns";
import { diffKnobs, knobsOf, validateKnobs } from "@/lib/rewards/configSchema";

const SC = REWARDS_CONFIG.score;
const TIERS = REWARDS_CONFIG.tiers;

describe("computeScore", () => {
  const full = {
    netSpend: SC.spendTarget,
    deliveredCount: SC.countTarget,
    monthsSinceFirstDelivery: SC.tenureMonths,
    activeMonthsOfLast6: 6,
    bookings: 100,
    cancelled: 0,
    kycComplete: true,
    held: 0,
  };
  it("gives 1000 for full marks on every factor", () => {
    assert.equal(computeScore(full, SC).score, 1000);
  });
  it("gives a new account with nothing 0, not credit for no cancellations", () => {
    const r = computeScore({ ...full, netSpend: 0, deliveredCount: 0, monthsSinceFirstDelivery: 0, activeMonthsOfLast6: 0, bookings: 0, kycComplete: false }, SC);
    assert.equal(r.score, 0);
  });
  it("takes the hold penalty off, capped", () => {
    assert.equal(computeScore({ ...full, held: 3 }, SC).score, 1000 - 3 * SC.heldPenaltyPerBooking);
    assert.equal(computeScore({ ...full, held: 1000 }, SC).score, 1000 - SC.heldPenaltyCap);
  });
  it("scores cancellations at zero at the ceiling rate", () => {
    const r = computeScore({ ...full, cancelled: 25 }, SC);
    assert.equal(r.factors.find((f) => f.key === "cancellations")?.contribution, 0);
  });
});

describe("tier rules", () => {
  it("places a score in the highest tier it reaches", () => {
    assert.equal(tierForScore(0, TIERS).key, TIERS[0].key);
    assert.equal(tierForScore(TIERS[2].minScore, TIERS).key, TIERS[2].key);
    assert.equal(tierForScore(1000, TIERS).key, TIERS[TIERS.length - 1].key);
  });
  it("moves up at once and down only after the grace", () => {
    const top = TIERS[2].key;
    assert.equal(applyTierRules({ currentTier: null, strikes: 0, score: 0, tiers: TIERS, graceMonths: 3 }).action, "START");
    assert.equal(applyTierRules({ currentTier: TIERS[0].key, strikes: 0, score: 1000, tiers: TIERS, graceMonths: 3 }).action, "UP");
    const first = applyTierRules({ currentTier: top, strikes: 0, score: 0, tiers: TIERS, graceMonths: 3 });
    assert.deepEqual([first.action, first.tier, first.strikes], ["HOLD", top, 1]);
    const third = applyTierRules({ currentTier: top, strikes: 2, score: 0, tiers: TIERS, graceMonths: 3 });
    assert.deepEqual([third.action, third.tier, third.strikes], ["DOWN", TIERS[0].key, 0]);
    const back = applyTierRules({ currentTier: top, strikes: 2, score: TIERS[2].minScore, tiers: TIERS, graceMonths: 3 });
    assert.deepEqual([back.action, back.strikes], ["SAME", 0]);
  });
  it("works out run dates and IST months", () => {
    assert.equal(runDateAfter("2026-11", 3), "2027-02-01");
    assert.equal(runDateAfter("2026-12", 1), "2027-01-01");
    assert.equal(istMonth(new Date("2026-12-31T19:00:00Z")), "2027-01");
  });
});

describe("campaigns", () => {
  const now = new Date("2027-01-10T06:00:00Z");
  const offer = (o: Partial<CampaignOffer>): CampaignOffer => ({
    id: "c",
    name: "C",
    bannerText: null,
    showBanner: false,
    multiplier: 2,
    audience: "ALL",
    prepaidOnly: false,
    tiers: [],
    startsAt: "2027-01-01T00:00:00Z",
    endsAt: "2027-02-01T00:00:00Z",
    maxShipmentsPerOrg: null,
    ...o,
  });
  const facts = { isBusinessAssociate: false, payAtHub: false, tierKey: "GOLD", now };
  it("picks the highest multiplier that applies, never stacking", () => {
    const r = bestCampaign([offer({ id: "a", multiplier: 1.5 }), offer({ id: "b", multiplier: 3 }), offer({ id: "x", multiplier: 5, audience: "BA" })], facts);
    assert.equal(r.campaign?.id, "b");
    assert.equal(r.overlapping, true);
  });
  it("respects dates, pay at hub, tier and audience", () => {
    assert.equal(bestCampaign([offer({ startsAt: "2027-01-11T00:00:00Z" })], facts).campaign, null);
    assert.equal(bestCampaign([offer({ prepaidOnly: true })], { ...facts, payAtHub: true }).campaign, null);
    assert.equal(bestCampaign([offer({ tiers: ["PLATINUM"] })], facts).campaign, null);
    assert.equal(bestCampaign([offer({ tiers: ["GOLD"] })], { ...facts, tierKey: null }).campaign, null);
    assert.equal(bestCampaign([offer({ audience: "STANDARD" })], facts).campaign?.id, "c");
  });
  it("multiplies with a coupon and clamps to campaignMaxPct", () => {
    const e = computeEarn({ rewardBase: 10000, tierRatePct: 1, payAtHub: false, campaignMultiplier: 2 });
    assert.equal(e.points, 200);
    assert.equal(e.campaignPoints, 100);
    const both = computeEarn({ rewardBase: 10000, tierRatePct: 2, payAtHub: false, campaignMultiplier: 3, boost: { multiplier: 3 } });
    assert.equal(both.ratePct, REWARDS_CONFIG.campaignMaxPct);
  });
  it("states campaigns", () => {
    const c = { isActive: true, startsAt: "2027-01-01T00:00:00Z", endsAt: "2027-02-01T00:00:00Z" };
    assert.equal(campaignState(c, now), "LIVE");
    assert.equal(campaignState({ ...c, isActive: false }, now), "PAUSED");
    assert.equal(campaignState(c, new Date("2027-03-01")), "ENDED");
    assert.equal(campaignState(c, new Date("2026-12-01")), "SCHEDULED");
  });
  it("parses the admin form with inclusive IST days", () => {
    const ok = parseCampaignForm({ ...EMPTY_CAMPAIGN_FORM, name: "Double Jan", showBanner: false, startsOn: "2027-01-01", endsOn: "2027-01-31" }, ["GOLD"]);
    assert.ok(ok.ok);
    if (ok.ok) {
      assert.equal(ok.draft.startsAt.toISOString(), "2026-12-31T18:30:00.000Z");
      assert.equal(ok.draft.endsAt.toISOString(), "2027-01-31T18:30:00.000Z");
    }
    const bad = parseCampaignForm({ ...EMPTY_CAMPAIGN_FORM, name: "x", multiplier: "9", startsOn: "2027-01-05", endsOn: "2027-01-01", tiers: ["NOPE"] }, ["GOLD"]);
    assert.ok(!bad.ok);
    if (!bad.ok) for (const k of ["name", "multiplier", "endsOn", "tiers", "bannerText"]) assert.ok(bad.errors[k], k);
  });
});

describe("topUpBonusFor", () => {
  const cfg = { slabs: [{ minAmount: 10000, pct: 1 }, { minAmount: 25000, pct: 2 }], maxPerTopUp: 1000, maxPerMonth: 1500 };
  it("uses the highest slab reached and both caps", () => {
    assert.equal(topUpBonusFor(9999, cfg, 0), 0);
    assert.equal(topUpBonusFor(10000, cfg, 0), 100);
    assert.equal(topUpBonusFor(30000, cfg, 0), 600);
    assert.equal(topUpBonusFor(100000, cfg, 0), 1000);
    assert.equal(topUpBonusFor(100000, cfg, 1200), 300);
    assert.equal(topUpBonusFor(100000, cfg, 2000), 0);
  });
});

describe("settings schema", () => {
  const knobs = knobsOf(REWARDS_CONFIG);
  it("accepts the code defaults", () => {
    assert.ok(validateKnobs(knobs).ok);
  });
  it("names the field that breaks a bound", () => {
    const bad = structuredClone(knobs);
    bad.tiers[2].earnPct = 99;
    bad.score.weights.spend = 0;
    const r = validateKnobs(bad);
    assert.ok(!r.ok);
    if (!r.ok) {
      assert.ok(r.errors["tiers.2.earnPct"]);
      assert.ok(r.errors["score.weights"]);
    }
  });
  it("lists only what changed", () => {
    const next = structuredClone(knobs);
    next.welcomeBonus = knobs.welcomeBonus + 50;
    const changes = diffKnobs(knobs, next);
    assert.equal(changes.length, 1);
    assert.equal(changes[0].path, "welcomeBonus");
  });
});
