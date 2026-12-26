/**
 * lib/rewards/score.ts
 *
 * The loyalty score and the tier rules (rewardsSystem.md section 5).
 *
 * PURE MODULE: no IO, no clock. The monthly job (./tiers.ts) gathers the
 * inputs, the simulator replays them through a draft config, and the Rewards
 * tab turns the result into words. The customer never sees the score, the
 * factors or the weights (D4): only a tier, a bar, and hints.
 */

import type { RewardsConfig, ScoreConfig, ScoreFactorKey, TierDef } from "./config";
import { SCORE_FACTOR_KEYS } from "./configSchema";

/** What one org did, as the monthly job counts it. */
export interface ScoreInputs {
  /** Net payable of delivered bookings, last 12 months, rupees. */
  netSpend: number;
  /** Delivered bookings, last 12 months. */
  deliveredCount: number;
  /** Whole months since the first ever delivery. 0 when there is none. */
  monthsSinceFirstDelivery: number;
  /** Of the last 6 calendar months (IST), how many had at least one booking. */
  activeMonthsOfLast6: number;
  /** Bookings made in the last 12 months, cancelled ones included. */
  bookings: number;
  cancelled: number;
  kycComplete: boolean;
  /** Bookings ops put on hold in the last 12 months. */
  held: number;
}

export interface ScoreFactor {
  key: ScoreFactorKey;
  /** 0..1 */
  value: number;
  /** percent */
  weight: number;
  /** Points of the 1000 this factor added. */
  contribution: number;
}

export interface ScoreResult {
  score: number;
  factors: ScoreFactor[];
  penalty: number;
}

const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);

export function factorValues(inputs: ScoreInputs, sc: ScoreConfig): Record<ScoreFactorKey, number> {
  const cancelRate = inputs.bookings > 0 ? inputs.cancelled / inputs.bookings : 0;
  return {
    spend: clamp01(inputs.netSpend / sc.spendTarget),
    count: clamp01(inputs.deliveredCount / sc.countTarget),
    tenure: clamp01(inputs.monthsSinceFirstDelivery / sc.tenureMonths),
    regularity: clamp01(inputs.activeMonthsOfLast6 / 6),
    // An org with no bookings has no cancellation record to reward.
    cancellations: inputs.bookings > 0 ? 1 - clamp01(cancelRate / sc.cancelRateCeiling) : 0,
    kyc: inputs.kycComplete ? 1 : 0,
  };
}

export function computeScore(inputs: ScoreInputs, sc: ScoreConfig): ScoreResult {
  const values = factorValues(inputs, sc);
  const factors = SCORE_FACTOR_KEYS.map((key) => {
    const weight = sc.weights[key];
    const contribution = values[key] * weight * 10; // weight is a percent of 1000
    return { key, value: round3(values[key]), weight, contribution: round1(contribution) };
  });
  const raw = factors.reduce((a, f) => a + f.contribution, 0);
  const penalty = Math.min(sc.heldPenaltyCap, Math.max(0, inputs.held) * sc.heldPenaltyPerBooking);
  const score = Math.max(0, Math.min(1000, Math.round(raw - penalty)));
  return { score, factors, penalty };
}

// ---------------------------------------------------------------------------
// Tiers
// ---------------------------------------------------------------------------

export function lowestTier(tiers: TierDef[]): TierDef {
  return tiers[0];
}

/** The tier a score reaches on its own. */
export function tierForScore(score: number, tiers: TierDef[]): TierDef {
  let found = tiers[0];
  for (const t of tiers) if (score >= t.minScore) found = t;
  return found;
}

export function tierByKey(key: string | null | undefined, tiers: TierDef[]): TierDef | null {
  return key ? tiers.find((t) => t.key === key) ?? null : null;
}

function rank(key: string, tiers: TierDef[]): number {
  const i = tiers.findIndex((t) => t.key === key);
  return i;
}

export type TierAction = "START" | "UP" | "DOWN" | "HOLD" | "SAME";

/**
 * Where an org lands after a monthly run (D5): an upgrade applies at once, a
 * downgrade only after the score has sat below the current tier for
 * `downgradeGraceMonths` runs in a row. A current tier that no longer exists
 * (renamed in a publish) is treated as a fresh start.
 */
export function applyTierRules(params: {
  currentTier: string | null;
  strikes: number;
  score: number;
  tiers: TierDef[];
  graceMonths: number;
}): { tier: string; strikes: number; action: TierAction; scoredTier: string } {
  const { tiers } = params;
  const scored = tierForScore(params.score, tiers);
  const current = tierByKey(params.currentTier, tiers);

  if (!current) return { tier: scored.key, strikes: 0, action: "START", scoredTier: scored.key };

  const diff = rank(scored.key, tiers) - rank(current.key, tiers);
  if (diff > 0) return { tier: scored.key, strikes: 0, action: "UP", scoredTier: scored.key };
  if (diff === 0) return { tier: current.key, strikes: 0, action: "SAME", scoredTier: scored.key };

  const strikes = params.strikes + 1;
  if (strikes >= params.graceMonths) {
    return { tier: scored.key, strikes: 0, action: "DOWN", scoredTier: scored.key };
  }
  return { tier: current.key, strikes, action: "HOLD", scoredTier: scored.key };
}

// ---------------------------------------------------------------------------
// What the customer sees (section 5.4)
// ---------------------------------------------------------------------------

/** How far from this tier's cut-off to the next one, 0..1. Null at the top. */
export function progressToNext(score: number, tier: TierDef, tiers: TierDef[]): { next: TierDef; fraction: number } | null {
  const i = tiers.findIndex((t) => t.key === tier.key);
  const next = tiers[i + 1];
  if (!next) return null;
  const span = next.minScore - tier.minScore;
  const fraction = span > 0 ? clamp01((score - tier.minScore) / span) : 0;
  return { next, fraction };
}

/** The bar in words, never in numbers. */
export function progressPhrase(fraction: number, nextName: string): string {
  if (fraction >= 0.9) return `You are nearly at ${nextName}`;
  if (fraction >= 0.6) return `You are about two thirds of the way to ${nextName}`;
  if (fraction >= 0.4) return `You are about halfway to ${nextName}`;
  if (fraction >= 0.2) return `You are about a third of the way to ${nextName}`;
  return `You are on your way to ${nextName}`;
}

const HINTS: Record<ScoreFactorKey, string> = {
  spend: "Ship more with us to move up faster",
  count: "Every delivered shipment counts towards your tier",
  tenure: "Your tier grows the longer you ship with us",
  regularity: "Book every month to move up faster",
  cancellations: "Fewer cancellations help your tier",
  kyc: "Complete your KYC to unlock progress",
};

/** Up to three hints from the factors with the most room left, heaviest first. */
export function tierHints(factors: ScoreFactor[], max = 3): string[] {
  return factors
    .map((f) => ({ key: f.key, headroom: f.weight * (1 - f.value) }))
    .filter((f) => f.headroom > 0.5)
    .sort((a, b) => b.headroom - a.headroom)
    .slice(0, max)
    .map((f) => HINTS[f.key]);
}

/**
 * The first IST day of the month `monthsAhead` after `periodMonth` ("2027-01"),
 * as a date string for copy: the run that would drop the tier.
 */
export function runDateAfter(periodMonth: string, monthsAhead: number): string {
  const [y, m] = periodMonth.split("-").map(Number);
  const total = y * 12 + (m - 1) + monthsAhead;
  const year = Math.floor(total / 12);
  const month = (total % 12) + 1;
  return `${year}-${String(month).padStart(2, "0")}-01`;
}

/** The IST month an instant falls in, "2027-01". */
export function istMonth(date: Date): string {
  const ist = new Date(date.getTime() + (5 * 60 + 30) * 60_000);
  return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** The tier that applies for earning: an active pin, else the earned tier, else the lowest. */
export function effectiveTier(params: {
  config: Pick<RewardsConfig, "tiers">;
  currentTier: string | null;
  pinnedTier: string | null;
}): TierDef {
  const { tiers } = params.config;
  return tierByKey(params.pinnedTier, tiers) ?? tierByKey(params.currentTier, tiers) ?? lowestTier(tiers);
}

function round1(n: number) {
  return Math.round(n * 10) / 10;
}
function round3(n: number) {
  return Math.round(n * 1000) / 1000;
}
