/**
 * lib/rewards/coupons.ts
 *
 * Coupon rules (rewardsSystem.md sections 9 and 10).
 *
 * PURE MODULE, browser safe. The review step runs it to show what a coupon
 * takes off, and the booking transaction runs it again on numbers read inside
 * the transaction before anything is written. The client copy is only a
 * preview.
 *
 * ── TWO KINDS OF CHECK ──────────────────────────────────────────────────────
 *   Account checks  (couponAccountBlock): active, dates, usage limits,
 *                   audience, assignment, new org, first booking. Need the
 *                   database, so only the server runs them; the review step is
 *                   only ever handed offers that passed.
 *   Booking checks  (couponBookingBlock): mode, destination, minimum total,
 *                   and whether there is anything left to take off after the
 *                   margin guard. Need only the booking, so both sides run them.
 *
 * ── STACKING (section 10) ───────────────────────────────────────────────────
 *   1. The coupon comes off first: percent of the gross total, capped at the
 *      coupon's rupee maximum, then at the margin guard.
 *   2. Points come off what is left (lib/rewards/redeem.ts takes the coupon
 *      out of its own limits), so points are what gets trimmed, never the
 *      coupon the customer chose.
 *   3. A bonus points coupon takes nothing off and is not counted against the
 *      margin guard: it costs nothing until the points are spent, when the
 *      guard applies again.
 * ────────────────────────────────────────────────────────────────────────────
 */

import { COUNTRY_TO_ISO } from "@/utils/data";

import { REWARDS_CONFIG, type CouponConfig } from "./config";
import { marginGuardRupees, type RedeemMode } from "./redeem";

export type CouponKindValue = "PUBLIC" | "ASSIGNED" | "AUTO";
export type CouponTypeValue = "PERCENT_OFF" | "BONUS_POINTS";
export type CouponAudienceValue = "ALL" | "STANDARD" | "BA";

/**
 * What the booking flow needs to know about a coupon. Serialisable; carries
 * only the effect and the booking-level conditions, never usage counts.
 */
export interface CouponOffer {
  id: string;
  code: string | null;
  title: string;
  kind: CouponKindValue;
  type: CouponTypeValue;
  percentOff: number | null;
  maxDiscountRupees: number | null;
  bonusMultiplier: number | null;
  bonusFlatPoints: number | null;
  mode: RedeemMode | null;
  countries: string[];
  minGrossTotal: number | null;
  /** ISO. Shown as "until 31 Dec". */
  validTo: string | null;
}

/** The full rule, as the server reads it. */
export interface CouponRule extends CouponOffer {
  audience: CouponAudienceValue;
  newOrgsOnly: boolean;
  firstBookingOnly: boolean;
  validFrom: Date | null;
  validToDate: Date | null;
  maxRedemptions: number | null;
  maxPerOrg: number | null;
  redemptionCount: number;
  isActive: boolean;
}

// ---------------------------------------------------------------------------
// Codes
// ---------------------------------------------------------------------------

/** A consignee country as the wizard holds it ("United States" or "US") as ISO alpha-2. */
export function destinationIso(country: string | null | undefined): string | null {
  const raw = String(country ?? "").trim();
  if (!raw) return null;
  if (raw.length === 2) return raw.toUpperCase();
  return COUNTRY_TO_ISO[raw] ?? null;
}

/** Uppercase, spaces and dashes dropped. Codes are case-insensitive (section 9.4). */
export function normaliseCouponCode(raw: string): string {
  return String(raw ?? "")
    .toUpperCase()
    .replace(/[\s-]+/g, "");
}

/** A to Z and 0 to 9 only, 4 to 20 characters. */
export function isValidCouponCode(code: string): boolean {
  return /^[A-Z0-9]{4,20}$/.test(code);
}

// ---------------------------------------------------------------------------
// Account checks (server only: the facts come from the database)
// ---------------------------------------------------------------------------

export type CouponAccountBlock =
  | "INACTIVE"
  | "NOT_STARTED"
  | "EXPIRED"
  | "USED_UP"
  | "ORG_LIMIT"
  | "NOT_FOR_ACCOUNT"
  | "NEW_ORGS_ONLY"
  | "FIRST_BOOKING_ONLY";

export interface CouponAccountFacts {
  isBusinessAssociate: boolean;
  /** This org is on the coupon's assignment list. Only matters for ASSIGNED. */
  assigned: boolean;
  /** The org has at least one delivered booking. */
  hasDelivered: boolean;
  /** The org has at least one booking that was not cancelled. */
  hasBooking: boolean;
  /** This org's APPLIED redemptions of this coupon. */
  orgUses: number;
}

export function couponAccountBlock(rule: CouponRule, facts: CouponAccountFacts, now: Date): CouponAccountBlock | null {
  if (!rule.isActive) return "INACTIVE";
  if (rule.validFrom && now.getTime() < rule.validFrom.getTime()) return "NOT_STARTED";
  if (rule.validToDate && now.getTime() > rule.validToDate.getTime()) return "EXPIRED";
  if (rule.maxRedemptions !== null && rule.redemptionCount >= rule.maxRedemptions) return "USED_UP";
  if (rule.kind === "ASSIGNED" && !facts.assigned) return "NOT_FOR_ACCOUNT";
  if (rule.audience === "BA" && !facts.isBusinessAssociate) return "NOT_FOR_ACCOUNT";
  if (rule.audience === "STANDARD" && facts.isBusinessAssociate) return "NOT_FOR_ACCOUNT";
  if (rule.maxPerOrg !== null && facts.orgUses >= rule.maxPerOrg) return "ORG_LIMIT";
  if (rule.newOrgsOnly && facts.hasDelivered) return "NEW_ORGS_ONLY";
  if (rule.firstBookingOnly && facts.hasBooking) return "FIRST_BOOKING_ONLY";
  return null;
}

export function couponAccountMessage(block: CouponAccountBlock, rule?: Pick<CouponRule, "validFrom" | "maxPerOrg">): string {
  switch (block) {
    case "INACTIVE":
    case "EXPIRED":
      return "This code has expired.";
    case "NOT_STARTED":
      return rule?.validFrom ? `This code works from ${shortDate(rule.validFrom)}.` : "This code isn't active yet.";
    case "USED_UP":
      return "This code has been fully used.";
    case "ORG_LIMIT":
      return rule?.maxPerOrg === 1 ? "You have already used this code." : "You have used this code as many times as it allows.";
    case "NOT_FOR_ACCOUNT":
      return "This code isn't available on your account.";
    case "NEW_ORGS_ONLY":
      return "This code is for accounts that haven't had a delivery yet.";
    case "FIRST_BOOKING_ONLY":
      return "This code is for your first booking.";
  }
}

// ---------------------------------------------------------------------------
// Booking checks and the discount (both sides)
// ---------------------------------------------------------------------------

export interface CouponBookingFacts {
  mode: RedeemMode;
  /** ISO alpha-2 destination, international only. */
  destinationCountry: string | null;
  /** Service plus door pickup, tax inclusive, markup included. */
  grossTotal: number;
  markupPercent: number;
  gstRatePercent: number;
  maxDiscountShareOfMarkup?: number;
}

export type CouponBookingBlock = "WRONG_MODE" | "WRONG_DESTINATION" | "BELOW_MIN_TOTAL" | "NOTHING_OFF";

export interface CouponApplication {
  /** Rupees off, tax inclusive. 0 for a bonus points coupon. */
  discount: number;
  /** Why the discount is less than the percent alone would give. */
  limitedBy: "MAX" | "MARGIN" | null;
}

function finite(n: unknown): number {
  const v = typeof n === "number" ? n : Number(n);
  return Number.isFinite(v) ? v : 0;
}

/** What a percent off coupon takes off this booking, before any eligibility check. */
export function couponDiscountFor(offer: CouponOffer, facts: CouponBookingFacts): CouponApplication {
  if (offer.type !== "PERCENT_OFF") return { discount: 0, limitedBy: null };

  const gross = Math.max(0, finite(facts.grossTotal));
  const pct = Math.min(REWARDS_CONFIG.coupons.maxPercentOff, Math.max(0, finite(offer.percentOff)));
  const raw = Math.floor((gross * pct) / 100);

  let discount = raw;
  let limitedBy: CouponApplication["limitedBy"] = null;

  if (offer.maxDiscountRupees !== null && offer.maxDiscountRupees >= 0 && offer.maxDiscountRupees < discount) {
    discount = Math.floor(offer.maxDiscountRupees);
    limitedBy = "MAX";
  }

  const margin = marginGuardRupees({
    grossTotal: gross,
    markupPercent: facts.markupPercent,
    gstRatePercent: facts.gstRatePercent,
    share: facts.maxDiscountShareOfMarkup ?? REWARDS_CONFIG.redeem.maxDiscountShareOfMarkup,
  });
  if (margin < discount) {
    discount = margin;
    limitedBy = "MARGIN";
  }

  return { discount: Math.max(0, discount), limitedBy };
}

export function couponBookingBlock(offer: CouponOffer, facts: CouponBookingFacts): CouponBookingBlock | null {
  if (offer.mode && offer.mode !== facts.mode) return "WRONG_MODE";
  if (offer.countries.length > 0) {
    const dest = (facts.destinationCountry ?? "").toUpperCase();
    if (facts.mode !== "INTERNATIONAL" || !offer.countries.includes(dest)) return "WRONG_DESTINATION";
  }
  if (offer.minGrossTotal !== null && finite(facts.grossTotal) < offer.minGrossTotal) return "BELOW_MIN_TOTAL";
  if (offer.type === "PERCENT_OFF" && couponDiscountFor(offer, facts).discount < 1) return "NOTHING_OFF";
  return null;
}

export function couponBookingMessage(block: CouponBookingBlock, offer: CouponOffer): string {
  switch (block) {
    case "WRONG_MODE":
      return offer.mode === "DOMESTIC" ? "This code is for domestic bookings only." : "This code is for international bookings only.";
    case "WRONG_DESTINATION":
      return "This code doesn't cover this destination.";
    case "BELOW_MIN_TOTAL":
      return `This code needs a booking of ${inr(offer.minGrossTotal ?? 0)} or more.`;
    case "NOTHING_OFF":
      return "This code can't take anything off this booking.";
  }
}

/** One sentence when the coupon gave less than its percent would. */
export function couponLimitMessage(offer: CouponOffer, app: CouponApplication): string | null {
  if (app.limitedBy === "MAX") return `This code takes off up to ${inr(offer.maxDiscountRupees ?? 0)}.`;
  if (app.limitedBy === "MARGIN") return `${inr(app.discount)} is the most this code can take off this booking.`;
  return null;
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

/** The effect in a few words: "10% off, up to ₹500", "2x points", "+300 points". */
export function couponEffectLabel(offer: Pick<CouponOffer, "type" | "percentOff" | "maxDiscountRupees" | "bonusMultiplier" | "bonusFlatPoints">): string {
  if (offer.type === "PERCENT_OFF") {
    const max = offer.maxDiscountRupees !== null ? `, up to ${inr(offer.maxDiscountRupees)}` : "";
    return `${offer.percentOff ?? 0}% off${max}`;
  }
  const parts: string[] = [];
  if (offer.bonusMultiplier && offer.bonusMultiplier > 1) parts.push(`${trimNumber(offer.bonusMultiplier)}x points`);
  if (offer.bonusFlatPoints && offer.bonusFlatPoints > 0) parts.push(`+${offer.bonusFlatPoints.toLocaleString("en-IN")} points`);
  return parts.join(" and ") || "Bonus points";
}

/** The booking-level conditions in one line, or null when there are none. */
export function couponConditionsLine(offer: CouponOffer): string | null {
  const bits: string[] = [];
  if (offer.mode === "DOMESTIC") bits.push("Domestic bookings");
  if (offer.mode === "INTERNATIONAL") bits.push("International bookings");
  if (offer.countries.length > 0) bits.push(`to ${offer.countries.join(", ")}`);
  if (offer.minGrossTotal) bits.push(`of ${inr(offer.minGrossTotal)} or more`);
  if (offer.validTo) bits.push(`until ${shortDate(new Date(offer.validTo))}`);
  if (bits.length === 0) return null;
  const line = bits.join(" ");
  return line.charAt(0).toUpperCase() + line.slice(1);
}

/**
 * Which auto-applied offer to pre-apply: the one worth the most on this
 * booking (section 9.2). A percent off is worth its rupees; a bonus points
 * coupon is worth the points it adds, one point being one rupee.
 */
export function bestAutoOffer<T extends CouponOffer>(
  offers: T[],
  facts: CouponBookingFacts,
  bonusValue: (offer: T) => number,
): T | null {
  let best: T | null = null;
  let bestValue = 0;
  for (const offer of offers) {
    if (offer.kind !== "AUTO" || couponBookingBlock(offer, facts)) continue;
    const value = offer.type === "PERCENT_OFF" ? couponDiscountFor(offer, facts).discount : bonusValue(offer);
    if (value > bestValue) {
      best = offer;
      bestValue = value;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Admin input
// ---------------------------------------------------------------------------

export interface CouponDraft {
  code: string | null;
  title: string;
  kind: CouponKindValue;
  type: CouponTypeValue;
  percentOff: number | null;
  maxDiscountRupees: number | null;
  bonusMultiplier: number | null;
  bonusFlatPoints: number | null;
  audience: CouponAudienceValue;
  mode: RedeemMode | null;
  countries: string[];
  minGrossTotal: number | null;
  newOrgsOnly: boolean;
  firstBookingOnly: boolean;
  validFrom: Date | null;
  validTo: Date | null;
  maxRedemptions: number | null;
  maxPerOrg: number | null;
}

/**
 * Field errors for a coupon an admin is saving, keyed by field. The hard
 * bounds (section 20) live here so the form cannot exceed them.
 */
export function validateCouponDraft(d: CouponDraft, config: CouponConfig = REWARDS_CONFIG.coupons): Record<string, string> {
  const e: Record<string, string> = {};
  const isInt = (n: number | null) => n === null || (Number.isInteger(n) && n >= 0);

  if (!d.title.trim()) e.title = "Give the coupon a name customers will see.";
  else if (d.title.trim().length > 60) e.title = "Keep the name under 60 characters.";

  if (d.kind === "AUTO") {
    if (d.code) e.code = "Auto-applied offers have no code.";
  } else if (d.kind === "PUBLIC" && !d.code) {
    e.code = "A public coupon needs a code.";
  }
  if (d.code && !isValidCouponCode(d.code)) e.code = "Use 4 to 20 letters and numbers, no spaces.";

  if (d.type === "PERCENT_OFF") {
    if (d.percentOff === null || !Number.isInteger(d.percentOff) || d.percentOff < 1 || d.percentOff > config.maxPercentOff) {
      e.percentOff = `Between 1 and ${config.maxPercentOff}%.`;
    }
    if (d.maxDiscountRupees === null || !Number.isInteger(d.maxDiscountRupees) || d.maxDiscountRupees < 1) {
      e.maxDiscountRupees = "Set the most this coupon takes off one booking.";
    }
  } else {
    const m = d.bonusMultiplier;
    const f = d.bonusFlatPoints;
    if (m !== null && (!(m > 1) || m > config.maxBonusMultiplier)) {
      e.bonusMultiplier = `More than 1 and at most ${config.maxBonusMultiplier}.`;
    }
    if (f !== null && (!Number.isInteger(f) || f < 1 || f > config.maxBonusFlatPoints)) {
      e.bonusFlatPoints = `Between 1 and ${config.maxBonusFlatPoints.toLocaleString("en-IN")}.`;
    }
    if (m === null && f === null) e.bonusMultiplier = "Set a multiplier, flat points, or both.";
  }

  if (d.countries.some((c) => !/^[A-Z]{2}$/.test(c))) e.countries = "Use two-letter country codes, like US or AE.";
  if (d.countries.length > 0 && d.mode === "DOMESTIC") e.countries = "Countries only apply to international bookings.";
  if (!isInt(d.minGrossTotal)) e.minGrossTotal = "A whole rupee amount.";
  if (!isInt(d.maxRedemptions) || d.maxRedemptions === 0) e.maxRedemptions = "A whole number above 0, or leave empty.";
  if (!isInt(d.maxPerOrg) || d.maxPerOrg === 0) e.maxPerOrg = "A whole number above 0, or leave empty.";
  if (d.validFrom && d.validTo && d.validTo.getTime() <= d.validFrom.getTime()) e.validTo = "Must be after the start.";

  return e;
}

// ---------------------------------------------------------------------------

function inr(n: number): string {
  return `₹${Math.round(n).toLocaleString("en-IN")}`;
}

function trimNumber(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "31 Dec", in IST. */
function shortDate(d: Date): string {
  const ist = new Date(d.getTime() + (5 * 60 + 30) * 60_000);
  return `${ist.getUTCDate()} ${MONTHS[ist.getUTCMonth()]}`;
}

// ---------------------------------------------------------------------------
// The admin form's wire shape
// ---------------------------------------------------------------------------

/** What the admin form sends. Strings where a field may be blank; dates as IST "YYYY-MM-DD". */
export interface CouponFormInput {
  code: string;
  title: string;
  kind: CouponKindValue;
  type: CouponTypeValue;
  percentOff: string;
  maxDiscountRupees: string;
  bonusMultiplier: string;
  bonusFlatPoints: string;
  audience: CouponAudienceValue;
  mode: "" | RedeemMode;
  countries: string;
  minGrossTotal: string;
  newOrgsOnly: boolean;
  firstBookingOnly: boolean;
  validFrom: string;
  validTo: string;
  maxRedemptions: string;
  maxPerOrg: string;
}

function numOrNull(raw: string): number | null {
  const t = String(raw ?? "").trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : Number.NaN;
}

/** "2027-01-31" as the start (or end) of that day in IST. Null when blank or invalid. */
export function istDay(raw: string, end: boolean): Date | null {
  const t = String(raw ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return null;
  const d = new Date(`${t}T${end ? "23:59:59.999" : "00:00:00.000"}+05:30`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** The IST "YYYY-MM-DD" of an instant, for filling the form's date inputs. */
export function istDayString(d: Date | null): string {
  if (!d) return "";
  const ist = new Date(d.getTime() + (5 * 60 + 30) * 60_000);
  return ist.toISOString().slice(0, 10);
}

export function parseCouponForm(input: CouponFormInput): CouponDraft {
  const isPercent = input.type === "PERCENT_OFF";
  const code = normaliseCouponCode(input.code);
  return {
    code: input.kind === "AUTO" || !code ? null : code,
    title: String(input.title ?? "").trim(),
    kind: input.kind,
    type: input.type,
    percentOff: isPercent ? numOrNull(input.percentOff) : null,
    maxDiscountRupees: isPercent ? numOrNull(input.maxDiscountRupees) : null,
    bonusMultiplier: isPercent ? null : numOrNull(input.bonusMultiplier),
    bonusFlatPoints: isPercent ? null : numOrNull(input.bonusFlatPoints),
    audience: input.audience,
    mode: input.mode === "" ? null : input.mode,
    countries: String(input.countries ?? "")
      .split(/[\s,]+/)
      .map((c) => c.trim().toUpperCase())
      .filter(Boolean),
    minGrossTotal: numOrNull(input.minGrossTotal),
    newOrgsOnly: Boolean(input.newOrgsOnly),
    firstBookingOnly: Boolean(input.firstBookingOnly),
    validFrom: istDay(input.validFrom, false),
    validTo: istDay(input.validTo, true),
    maxRedemptions: numOrNull(input.maxRedemptions),
    maxPerOrg: numOrNull(input.maxPerOrg),
  };
}

/** A new coupon's starting values. */
export const EMPTY_COUPON_FORM: CouponFormInput = {
  code: "",
  title: "",
  kind: "PUBLIC",
  type: "PERCENT_OFF",
  percentOff: "10",
  maxDiscountRupees: "500",
  bonusMultiplier: "",
  bonusFlatPoints: "",
  audience: "ALL",
  mode: "",
  countries: "",
  minGrossTotal: "",
  newOrgsOnly: false,
  firstBookingOnly: false,
  validFrom: "",
  validTo: "",
  maxRedemptions: "",
  maxPerOrg: "1",
};

