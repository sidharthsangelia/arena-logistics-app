/**
 * lib/rewards/earn.ts
 *
 * The earn formula (rewardsSystem.md section 6), and the small date and
 * lifecycle rules around it.
 *
 * PURE MODULE: no IO, no clock (every "now" is passed in).
 */

import { REWARDS_CONFIG, type Milestone, type RewardsConfig } from "./config";

// ---------------------------------------------------------------------------
// Earn
// ---------------------------------------------------------------------------

/** The knobs the earn formula reads. A full RewardsConfig fits. */
export type EarnConfig = Pick<RewardsConfig, "payAtHubMultiplier" | "maxEarnPct" | "campaignMaxPct" | "maxPointsPerShipment">;

export interface EarnInput {
  rewardBase: number;
  /** The org's rate, percent: its tier's, or config.interimEarnPct while tiers are off. */
  tierRatePct: number;
  /** True for pay at hub bookings (Shipment.paymentDeferred). */
  payAtHub: boolean;
  /** A bonus points coupon (section 9): multiplies the rate, adds flat points, or both. */
  boost?: { multiplier?: number | null; flatPoints?: number | null } | null;
  /** A campaign's multiplier (section 12.5). Multiplies with the coupon's. */
  campaignMultiplier?: number | null;
  config?: EarnConfig;
}

export interface Earn {
  points: number;
  /** The effective rate actually applied, percent, after the payment factor and caps. */
  ratePct: number;
  paymentFactor: number;
  /** How many of `points` the coupon added. 0 without one. */
  boostPoints: number;
  /** How many of `points` the campaign added. 0 without one. */
  campaignPoints: number;
}

function multiplierOf(raw: unknown): number {
  const n = Number(raw ?? 0);
  return Number.isFinite(n) && n > 1 ? n : 1;
}

export function computeEarn(input: EarnInput): Earn {
  const config = input.config ?? REWARDS_CONFIG;
  const paymentFactor = input.payAtHub ? config.payAtHubMultiplier : 1;
  const rawRate = Math.max(0, input.tierRatePct) * paymentFactor;
  const everydayPct = Math.min(rawRate, config.maxEarnPct);

  // A boost may go past the everyday ceiling, up to campaignMaxPct (section 6).
  // Campaign and coupon multiply, then the result is clamped.
  const campaign = multiplierOf(input.campaignMultiplier);
  const coupon = multiplierOf(input.boost?.multiplier);
  const rateWith = (m: number) => (m > 1 ? Math.min(everydayPct * m, config.campaignMaxPct) : everydayPct);
  const ratePct = rateWith(campaign * coupon);
  const flatRaw = Number(input.boost?.flatPoints ?? 0);
  const flat = Number.isFinite(flatRaw) && flatRaw > 0 ? Math.floor(flatRaw) : 0;

  const base = Number.isFinite(input.rewardBase) ? Math.max(0, input.rewardBase) : 0;
  const cap = (n: number) => Math.max(0, Math.min(n, config.maxPointsPerShipment));
  const plain = cap(Math.round((base * everydayPct) / 100));
  const campaignOnly = cap(Math.round((base * rateWith(campaign)) / 100));
  const points = cap(Math.round((base * ratePct) / 100) + flat);

  return {
    points,
    ratePct: round3(ratePct),
    paymentFactor,
    boostPoints: Math.max(0, points - campaignOnly),
    campaignPoints: Math.max(0, campaignOnly - plain),
  };
}

/** The rate a booking earns at for a given tier rate, pay at hub factor and ceiling applied. */
export function effectiveEarnPct(payAtHub: boolean, config: EarnConfig & { interimEarnPct?: number } = REWARDS_CONFIG, tierRatePct?: number): number {
  return computeEarn({ rewardBase: 0, tierRatePct: tierRatePct ?? config.interimEarnPct ?? REWARDS_CONFIG.interimEarnPct, payAtHub, config }).ratePct;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

// ---------------------------------------------------------------------------
// Vesting (section 7)
// ---------------------------------------------------------------------------

export type EarnState = "PENDING" | "AVAILABLE" | "VOIDED";

export interface ShipmentRewardState {
  status: string; // ShipmentStatus
  paymentDeferred: boolean;
  paymentCollectionStatus: string; // PaymentCollectionStatus
}

/**
 * Where a booking's earn should be, given the shipment as it is now.
 *
 * The caller only ever moves PENDING to AVAILABLE or VOIDED, and VOIDED back to
 * PENDING (a cancellation undone, a written-off balance later paid). AVAILABLE
 * never goes back: once points are spendable there is no clawback (section 7).
 */
export function desiredEarnState(s: ShipmentRewardState): EarnState {
  if (s.status === "CANCELLED") return "VOIDED";
  if (s.paymentDeferred && s.paymentCollectionStatus === "WRITTEN_OFF") return "VOIDED";

  const delivered = s.status === "DELIVERED";
  const paid = !s.paymentDeferred || s.paymentCollectionStatus === "COLLECTED";
  return delivered && paid ? "AVAILABLE" : "PENDING";
}

/** Plain words for why points are still pending. */
export function pendingReason(s: ShipmentRewardState): string {
  const delivered = s.status === "DELIVERED";
  if (!s.paymentDeferred) return "Unlocks when this shipment is delivered";
  if (!delivered) return "Unlocks when this shipment is delivered and paid";
  return "Unlocks when this shipment is paid";
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

/**
 * Calendar months later, clamped to the last day of the month (31 Jan + 1 month
 * is 28 or 29 Feb, never 3 Mar).
 */
export function addMonths(date: Date, months: number): Date {
  const d = new Date(date.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}

const IST_OFFSET_MS = (5 * 60 + 30) * 60_000;

/** { year, month (1-12), day } of an instant, in IST. */
export function istDateParts(date: Date): { year: number; month: number; day: number } {
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  return { year: ist.getUTCFullYear(), month: ist.getUTCMonth() + 1, day: ist.getUTCDate() };
}

/**
 * Which anniversary year, if any, falls on `today` (IST) for an org whose first
 * delivery was `firstDelivery`. A 29 Feb first delivery celebrates on 28 Feb in
 * other years. Returns null when today is not the day, or it is the same year.
 */
export function anniversaryYearDue(firstDelivery: Date, today: Date): number | null {
  const first = istDateParts(firstDelivery);
  const now = istDateParts(today);
  if (now.year <= first.year) return null;

  const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const day = first.month === 2 && first.day === 29 && !isLeap(now.year) ? 28 : first.day;

  return now.month === first.month && now.day === day ? now.year : null;
}

// ---------------------------------------------------------------------------
// Milestones (section 12.2)
// ---------------------------------------------------------------------------

/**
 * Milestones an org has reached and not been paid for.
 *
 * `deliveredBeforeLaunch` is how many bookings the org had delivered when the
 * program started. A milestone already behind it at launch is not paid: a
 * customer with 120 deliveries would otherwise collect four bonuses on day one
 * for history the program never asked for. The progress bar still counts every
 * delivery, so the next milestone is reached the same way as everyone else's.
 */
export function milestonesDue(params: {
  deliveredCount: number;
  deliveredBeforeLaunch: number;
  alreadyAwarded: ReadonlySet<number>;
  milestones?: Milestone[];
}): Milestone[] {
  const list = params.milestones ?? REWARDS_CONFIG.milestones;
  return list.filter(
    (m) =>
      params.deliveredCount >= m.threshold &&
      params.deliveredBeforeLaunch < m.threshold &&
      !params.alreadyAwarded.has(m.threshold),
  );
}

/** The next milestone ahead of a delivered count, or null past the last one. */
export function nextMilestone(deliveredCount: number, milestones: Milestone[] = REWARDS_CONFIG.milestones): Milestone | null {
  return milestones.find((m) => m.threshold > deliveredCount) ?? null;
}
