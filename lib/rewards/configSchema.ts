/**
 * lib/rewards/configSchema.ts
 *
 * The admin settings editor's rules: which knobs it may change, the hard bounds
 * they must sit inside (section 20), and a plain-words diff for the confirm
 * step before a publish.
 *
 * PURE MODULE, browser safe: the editor validates as the admin types, and the
 * publish action runs the same check on the server before anything is written.
 */

import {
  REWARDS_BOUNDS,
  REWARDS_CONFIG,
  type RewardsConfig,
  type ScoreFactorKey,
} from "./config";

/** Everything the panel edits. Coupon bounds are code, so they are not here. */
export type RewardKnobs = Omit<RewardsConfig, "version" | "coupons">;

export const SCORE_FACTOR_LABELS: Record<ScoreFactorKey, string> = {
  spend: "Net spend, 12 months",
  count: "Delivered shipments, 12 months",
  tenure: "Time since first delivery",
  regularity: "Months with a booking, last 6",
  cancellations: "Few cancellations",
  kyc: "KYC complete",
};

export const SCORE_FACTOR_KEYS = Object.keys(SCORE_FACTOR_LABELS) as ScoreFactorKey[];

export function knobsOf(config: RewardsConfig): RewardKnobs {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { version, coupons, ...knobs } = config;
  return structuredClone(knobs);
}

/** A full config from published knobs. Coupon bounds always come from code. */
export function configFromKnobs(knobs: RewardKnobs, version: string): RewardsConfig {
  return { ...structuredClone(knobs), version, coupons: REWARDS_CONFIG.coupons };
}

export type KnobErrors = Record<string, string>;

function num(v: unknown): number {
  return typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
}

/**
 * Check a set of knobs against the hard bounds. Returns cleaned knobs (numbers
 * coerced, tiers and slabs sorted) or the errors keyed by field path, e.g.
 * "tiers.2.earnPct".
 */
export function validateKnobs(
  input: unknown,
): { ok: true; knobs: RewardKnobs } | { ok: false; errors: KnobErrors } {
  const e: KnobErrors = {};
  const src = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const B = REWARDS_BOUNDS;

  const range = (path: string, raw: unknown, [lo, hi]: readonly [number, number], opts: { int?: boolean } = {}): number => {
    const n = num(raw);
    if (!Number.isFinite(n)) {
      e[path] = "Enter a number.";
      return 0;
    }
    if (opts.int && !Number.isInteger(n)) {
      e[path] = "Whole numbers only.";
      return n;
    }
    if (n < lo || n > hi) e[path] = `Between ${lo.toLocaleString("en-IN")} and ${hi.toLocaleString("en-IN")}.`;
    return n;
  };

  const knobs: RewardKnobs = {
    interimEarnPct: range("interimEarnPct", src.interimEarnPct, B.interimEarnPct),
    payAtHubMultiplier: range("payAtHubMultiplier", src.payAtHubMultiplier, B.payAtHubMultiplier),
    maxEarnPct: range("maxEarnPct", src.maxEarnPct, B.maxEarnPct),
    campaignMaxPct: range("campaignMaxPct", src.campaignMaxPct, B.campaignMaxPct),
    maxPointsPerShipment: range("maxPointsPerShipment", src.maxPointsPerShipment, B.maxPointsPerShipment, { int: true }),
    expiryMonths: range("expiryMonths", src.expiryMonths, B.expiryMonths, { int: true }),
    welcomeBonus: range("welcomeBonus", src.welcomeBonus, B.welcomeBonus, { int: true }),
    anniversaryBonus: range("anniversaryBonus", src.anniversaryBonus, B.anniversaryBonus, { int: true }),
    milestones: [],
    redeem: { domestic: { minTotal: 0, capPct: 0 }, international: { minTotal: 0, capPct: 0 }, minPoints: 0, maxDiscountShareOfMarkup: 0, refundMinValidityDays: 0 },
    tiers: [],
    score: {
      weights: { spend: 0, count: 0, tenure: 0, regularity: 0, cancellations: 0, kyc: 0 },
      spendTarget: 0,
      countTarget: 0,
      tenureMonths: 0,
      cancelRateCeiling: 0,
      heldPenaltyPerBooking: 0,
      heldPenaltyCap: 0,
      downgradeGraceMonths: 0,
    },
    topUp: { slabs: [], maxPerTopUp: 0, maxPerMonth: 0 },
  };

  if (knobs.campaignMaxPct < knobs.maxEarnPct && !e.campaignMaxPct) {
    e.campaignMaxPct = "Must be at least the everyday ceiling.";
  }

  // ── Milestones ──────────────────────────────────────────────────────────
  const milestones = Array.isArray(src.milestones) ? src.milestones : [];
  if (milestones.length > B.milestoneCount[1]) e.milestones = `At most ${B.milestoneCount[1]} milestones.`;
  knobs.milestones = milestones.map((m, i) => {
    const r = (m ?? {}) as Record<string, unknown>;
    return {
      threshold: range(`milestones.${i}.threshold`, r.threshold, [1, 100000], { int: true }),
      points: range(`milestones.${i}.points`, r.points, B.milestoneBonus, { int: true }),
    };
  });
  knobs.milestones.sort((a, b) => a.threshold - b.threshold);
  if (new Set(knobs.milestones.map((m) => m.threshold)).size !== knobs.milestones.length) {
    e.milestones = "Two milestones have the same number of shipments.";
  }

  // ── Redemption ──────────────────────────────────────────────────────────
  const red = (src.redeem ?? {}) as Record<string, unknown>;
  const dom = (red.domestic ?? {}) as Record<string, unknown>;
  const intl = (red.international ?? {}) as Record<string, unknown>;
  knobs.redeem = {
    domestic: {
      minTotal: range("redeem.domestic.minTotal", dom.minTotal, B.redeemMinTotal, { int: true }),
      capPct: range("redeem.domestic.capPct", dom.capPct, B.redeemCapPct),
    },
    international: {
      minTotal: range("redeem.international.minTotal", intl.minTotal, B.redeemMinTotal, { int: true }),
      capPct: range("redeem.international.capPct", intl.capPct, B.redeemCapPct),
    },
    minPoints: range("redeem.minPoints", red.minPoints, B.minPoints, { int: true }),
    maxDiscountShareOfMarkup: range("redeem.maxDiscountShareOfMarkup", red.maxDiscountShareOfMarkup, B.maxDiscountShareOfMarkup),
    refundMinValidityDays: range("redeem.refundMinValidityDays", red.refundMinValidityDays, B.refundMinValidityDays, { int: true }),
  };

  // ── Tiers ───────────────────────────────────────────────────────────────
  const tiers = Array.isArray(src.tiers) ? src.tiers : [];
  if (tiers.length < B.tierCount[0] || tiers.length > B.tierCount[1]) {
    e.tiers = `Between ${B.tierCount[0]} and ${B.tierCount[1]} tiers.`;
  }
  knobs.tiers = tiers.map((t, i) => {
    const r = (t ?? {}) as Record<string, unknown>;
    const key = typeof r.key === "string" ? r.key.trim().toUpperCase() : "";
    const name = typeof r.name === "string" ? r.name.trim() : "";
    if (!/^[A-Z][A-Z0-9_]{1,19}$/.test(key)) e[`tiers.${i}.key`] = "2 to 20 capital letters, digits or _.";
    if (!name || name.length > 30) e[`tiers.${i}.name`] = "1 to 30 characters.";
    return {
      key,
      name,
      minScore: range(`tiers.${i}.minScore`, r.minScore, B.score, { int: true }),
      earnPct: range(`tiers.${i}.earnPct`, r.earnPct, B.tierEarnPct),
      expiryMonths: range(`tiers.${i}.expiryMonths`, r.expiryMonths, B.tierExpiryMonths, { int: true }),
    };
  });
  knobs.tiers.forEach((t, i) => {
    if (i === 0 && t.minScore !== 0) e[`tiers.0.minScore`] = "The first tier starts at 0.";
    if (i > 0 && t.minScore <= knobs.tiers[i - 1].minScore) e[`tiers.${i}.minScore`] = "Must be higher than the tier above it.";
  });
  if (new Set(knobs.tiers.map((t) => t.key)).size !== knobs.tiers.length) e.tiers = "Two tiers have the same key.";

  // ── Score ───────────────────────────────────────────────────────────────
  const sc = (src.score ?? {}) as Record<string, unknown>;
  const w = (sc.weights ?? {}) as Record<string, unknown>;
  for (const key of SCORE_FACTOR_KEYS) {
    knobs.score.weights[key] = range(`score.weights.${key}`, w[key], [0, 100]);
  }
  const weightSum = SCORE_FACTOR_KEYS.reduce((a, k) => a + knobs.score.weights[k], 0);
  if (Math.abs(weightSum - 100) > 0.001) e["score.weights"] = `Weights add up to ${Number(weightSum.toFixed(2))}%, not 100%.`;
  knobs.score.spendTarget = range("score.spendTarget", sc.spendTarget, [1000, 100000000], { int: true });
  knobs.score.countTarget = range("score.countTarget", sc.countTarget, [1, 100000], { int: true });
  knobs.score.tenureMonths = range("score.tenureMonths", sc.tenureMonths, [1, 120], { int: true });
  knobs.score.cancelRateCeiling = range("score.cancelRateCeiling", sc.cancelRateCeiling, [0.01, 1]);
  knobs.score.heldPenaltyPerBooking = range("score.heldPenaltyPerBooking", sc.heldPenaltyPerBooking, [0, 200], { int: true });
  knobs.score.heldPenaltyCap = range("score.heldPenaltyCap", sc.heldPenaltyCap, [0, 1000], { int: true });
  knobs.score.downgradeGraceMonths = range("score.downgradeGraceMonths", sc.downgradeGraceMonths, B.downgradeGraceMonths, { int: true });

  // ── Top-up bonus ────────────────────────────────────────────────────────
  const tu = (src.topUp ?? {}) as Record<string, unknown>;
  const slabs = Array.isArray(tu.slabs) ? tu.slabs : [];
  if (slabs.length > B.topUpSlabCount[1]) e["topUp.slabs"] = `At most ${B.topUpSlabCount[1]} slabs.`;
  knobs.topUp = {
    slabs: slabs.map((sl, i) => {
      const r = (sl ?? {}) as Record<string, unknown>;
      return {
        minAmount: range(`topUp.slabs.${i}.minAmount`, r.minAmount, [100, 100000000], { int: true }),
        pct: range(`topUp.slabs.${i}.pct`, r.pct, B.topUpPct),
      };
    }),
    maxPerTopUp: range("topUp.maxPerTopUp", tu.maxPerTopUp, B.topUpCap, { int: true }),
    maxPerMonth: range("topUp.maxPerMonth", tu.maxPerMonth, B.topUpCap, { int: true }),
  };
  knobs.topUp.slabs.sort((a, b) => a.minAmount - b.minAmount);
  if (new Set(knobs.topUp.slabs.map((s) => s.minAmount)).size !== knobs.topUp.slabs.length) {
    e["topUp.slabs"] = "Two slabs start at the same amount.";
  }

  return Object.keys(e).length > 0 ? { ok: false, errors: e } : { ok: true, knobs };
}

// ---------------------------------------------------------------------------
// Diff
// ---------------------------------------------------------------------------

export interface KnobChange {
  path: string;
  label: string;
  before: string;
  after: string;
}

const FIELD_LABELS: Record<string, string> = {
  interimEarnPct: "Earn rate without tiers, %",
  payAtHubMultiplier: "Pay at hub multiplier",
  maxEarnPct: "Everyday earn ceiling, %",
  campaignMaxPct: "Boosted earn ceiling, %",
  maxPointsPerShipment: "Most points per shipment",
  expiryMonths: "Expiry without tiers, months",
  welcomeBonus: "Welcome bonus",
  anniversaryBonus: "Anniversary bonus",
  "redeem.domestic.minTotal": "Domestic: smallest booking to use points",
  "redeem.domestic.capPct": "Domestic: most of a booking paid in points, %",
  "redeem.international.minTotal": "International: smallest booking to use points",
  "redeem.international.capPct": "International: most of a booking paid in points, %",
  "redeem.minPoints": "Balance needed to use points",
  "redeem.maxDiscountShareOfMarkup": "Most of the markup discounts may use",
  "redeem.refundMinValidityDays": "Refunded points last at least, days",
  "score.spendTarget": "Score: spend for full marks",
  "score.countTarget": "Score: shipments for full marks",
  "score.tenureMonths": "Score: months for full tenure",
  "score.cancelRateCeiling": "Score: cancellation rate that scores zero",
  "score.heldPenaltyPerBooking": "Score: penalty per held booking",
  "score.heldPenaltyCap": "Score: most penalty",
  "score.downgradeGraceMonths": "Months below a tier before it drops",
  "topUp.maxPerTopUp": "Top-up bonus: most per top-up",
  "topUp.maxPerMonth": "Top-up bonus: most per month",
};

function show(v: unknown): string {
  if (v === undefined) return "none";
  if (typeof v === "number") return v.toLocaleString("en-IN");
  return String(v);
}

/** Every changed field, in plain words. Lists (tiers, milestones, slabs) are compared as a whole line each. */
export function diffKnobs(before: RewardKnobs, after: RewardKnobs): KnobChange[] {
  const out: KnobChange[] = [];
  const flat = (k: RewardKnobs): Record<string, string> => {
    const r: Record<string, string> = {};
    const scalar = (path: string, v: unknown) => (r[path] = show(v));
    for (const key of Object.keys(FIELD_LABELS)) {
      const v = key.split(".").reduce<unknown>((o, part) => (o as Record<string, unknown> | undefined)?.[part], k);
      scalar(key, v);
    }
    for (const fk of SCORE_FACTOR_KEYS) r[`score.weights.${fk}`] = `${show(k.score.weights[fk])}%`;
    r.tiers = k.tiers.map((t) => `${t.name} (${t.key}) from ${t.minScore}, ${t.earnPct}%, ${t.expiryMonths} months`).join("; ");
    r.milestones = k.milestones.map((m) => `${m.threshold}: ${m.points}`).join(", ") || "none";
    r["topUp.slabs"] = k.topUp.slabs.map((s) => `${s.minAmount.toLocaleString("en-IN")}: ${s.pct}%`).join(", ") || "none";
    return r;
  };
  const a = flat(before);
  const b = flat(after);
  for (const path of Object.keys(b)) {
    if (a[path] === b[path]) continue;
    const label =
      FIELD_LABELS[path] ??
      (path.startsWith("score.weights.")
        ? `Score weight: ${SCORE_FACTOR_LABELS[path.split(".")[2] as ScoreFactorKey]}`
        : path === "tiers"
          ? "Tiers"
          : path === "milestones"
            ? "Milestones"
            : "Top-up bonus slabs");
    out.push({ path, label, before: a[path] ?? "none", after: b[path] });
  }
  return out;
}

/** The version string ledger rows record for a published version. */
export function publishedVersionLabel(version: number): string {
  return `db-${version}`;
}
