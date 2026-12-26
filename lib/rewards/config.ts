/**
 * lib/rewards/config.ts
 *
 * The rewards program's knobs, as code constants for phase 1.
 *
 * PURE MODULE: no IO, no env, safe to import from client components (the rate
 * cards use it for "Earn about ₹X"). Env-driven switches live in ./flags.ts.
 *
 * rewardsSystem.md section 20 lists every knob. These are the DEFAULTS: admins
 * publish changed numbers from /arena-dashboard/rewards/settings into the
 * RewardConfigVersion table, and the server reads the live set through
 * lib/rewards/liveConfig.ts. Every ledger row records the version that produced
 * it ("code-4" for these defaults, "db-7" for published version 7).
 *
 * Tiers (phase 4) apply only while REWARDS_TIERS_ENABLED is on. Until then
 * everyone earns at interimEarnPct, every batch lasts expiryMonths, and the
 * tier rows record is "INTERIM".
 *
 * The hard bounds (REWARDS_BOUNDS, and CouponConfig) are code and cannot be
 * changed from the panel.
 */

export const REWARDS_CONFIG_VERSION = "code-4";

/** What tierAtEarn says until the score and tiers ship. */
export const INTERIM_TIER = "INTERIM";

export interface Milestone {
  /** Lifetime delivered bookings that unlock it. */
  threshold: number;
  points: number;
}

/** One loyalty tier (section 5.2). `key` is stored on ledger rows, so it never changes once used. */
export interface TierDef {
  key: string;
  name: string;
  /** Score from which this tier applies, 0 to 1000. The first tier is 0. */
  minScore: number;
  earnPct: number;
  /** How long a batch that vests in this tier stays spendable. */
  expiryMonths: number;
}

export type ScoreFactorKey = "spend" | "count" | "tenure" | "regularity" | "cancellations" | "kyc";

/** Score factors and their weights (section 5.1). Weights are percents and add up to 100. */
export interface ScoreConfig {
  weights: Record<ScoreFactorKey, number>;
  /** Net spend over 12 months that scores full marks, rupees. */
  spendTarget: number;
  /** Delivered shipments over 12 months that score full marks. */
  countTarget: number;
  /** Months since the first delivery that score full marks. */
  tenureMonths: number;
  /** Cancellation rate (0..1) at which the factor reaches zero. */
  cancelRateCeiling: number;
  /** Score taken off per booking ops put on hold in the last 12 months. */
  heldPenaltyPerBooking: number;
  heldPenaltyCap: number;
  /** Monthly runs in a row below the tier before it drops (D5). */
  downgradeGraceMonths: number;
}

/** Wallet top-up bonus (section 12.4). */
export interface TopUpConfig {
  /** Ascending by minAmount. The highest slab reached applies. */
  slabs: { minAmount: number; pct: number }[];
  maxPerTopUp: number;
  maxPerMonth: number;
}

export interface RewardsConfig {
  version: string;
  /** Everyone's earn rate until tiers ship, as a percent of the reward base. */
  interimEarnPct: number;
  /** Pay at hub bookings earn the rate times this (D9). */
  payAtHubMultiplier: number;
  /** Everyday ceiling on the effective rate. */
  maxEarnPct: number;
  maxPointsPerShipment: number;
  /**
   * Ceiling on the rate once a boost (a bonus points coupon, later campaigns)
   * is applied. The only thing allowed past maxEarnPct (section 6).
   */
  campaignMaxPct: number;
  /** How long a batch stays spendable once it vests. */
  expiryMonths: number;
  welcomeBonus: number;
  anniversaryBonus: number;
  milestones: Milestone[];
  redeem: RedeemConfig;
  coupons: CouponConfig;
  /** Ascending by minScore; the first one is where every org starts. */
  tiers: TierDef[];
  score: ScoreConfig;
  topUp: TopUpConfig;
}

/** Hard bounds on what a coupon may be set to (section 20), and the code guard. */
export interface CouponConfig {
  maxPercentOff: number;
  maxBonusMultiplier: number;
  maxBonusFlatPoints: number;
  /** Wrong codes an org may type in an hour before it is made to wait. */
  wrongCodesPerHour: number;
}

/** Redemption rules for one mode (D10, section 8.1). */
export interface RedeemModeRule {
  /** Gross booking total, tax inclusive, below which points cannot be used. */
  minTotal: number;
  /** Most of the booking (after any coupon) that points may pay, percent. */
  capPct: number;
}

export interface RedeemConfig {
  domestic: RedeemModeRule;
  international: RedeemModeRule;
  /**
   * Balance needed before points can be used at all. Not a per-booking
   * minimum: once there, any whole number up to the booking's limit can be
   * used, so small bookings, where the margin guard allows only a few rupees,
   * can still take something off.
   */
  minPoints: number;
  /** Coupon plus points may use at most this share of the markup earned (D15). */
  maxDiscountShareOfMarkup: number;
  /** A refunded batch stays spendable at least this long (section 8.5). */
  refundMinValidityDays: number;
}

export const REWARDS_CONFIG: RewardsConfig = {
  version: REWARDS_CONFIG_VERSION,
  interimEarnPct: 1,
  payAtHubMultiplier: 0.8,
  maxEarnPct: 3,
  maxPointsPerShipment: 5000,
  campaignMaxPct: 6,
  expiryMonths: 12,
  welcomeBonus: 100,
  anniversaryBonus: 300,
  milestones: [
    { threshold: 10, points: 200 },
    { threshold: 25, points: 400 },
    { threshold: 50, points: 750 },
    { threshold: 100, points: 1500 },
    { threshold: 250, points: 4000 },
  ],
  redeem: {
    domestic: { minTotal: 300, capPct: 20 },
    international: { minTotal: 2000, capPct: 20 },
    minPoints: 50,
    maxDiscountShareOfMarkup: 0.5,
    refundMinValidityDays: 30,
  },
  coupons: {
    maxPercentOff: 50,
    maxBonusMultiplier: 5,
    maxBonusFlatPoints: 5000,
    wrongCodesPerHour: 10,
  },
  // Placeholders until management signs the numbers off (section 21).
  tiers: [
    { key: "BLUE", name: "Blue", minScore: 0, earnPct: 1, expiryMonths: 12 },
    { key: "SILVER", name: "Silver", minScore: 250, earnPct: 1.5, expiryMonths: 12 },
    { key: "GOLD", name: "Gold", minScore: 500, earnPct: 2, expiryMonths: 18 },
    { key: "PLATINUM", name: "Platinum", minScore: 750, earnPct: 2.5, expiryMonths: 24 },
  ],
  score: {
    weights: { spend: 35, count: 25, tenure: 10, regularity: 15, cancellations: 10, kyc: 5 },
    spendTarget: 500000,
    countTarget: 120,
    tenureMonths: 24,
    cancelRateCeiling: 0.25,
    heldPenaltyPerBooking: 10,
    heldPenaltyCap: 100,
    downgradeGraceMonths: 3,
  },
  topUp: {
    slabs: [
      { minAmount: 10000, pct: 1 },
      { minAmount: 25000, pct: 1.5 },
      { minAmount: 50000, pct: 2 },
    ],
    maxPerTopUp: 1500,
    maxPerMonth: 3000,
  },
};

/**
 * Hard bounds (section 20). The settings panel cannot publish outside these;
 * changing one is a code change on purpose.
 */
export const REWARDS_BOUNDS = {
  tierEarnPct: [0, 5],
  tierExpiryMonths: [6, 36],
  tierCount: [1, 6],
  score: [0, 1000],
  downgradeGraceMonths: [1, 6],
  payAtHubMultiplier: [0.5, 1],
  maxEarnPct: [0, 5],
  campaignMaxPct: [0, 10],
  maxPointsPerShipment: [100, 50000],
  interimEarnPct: [0, 5],
  expiryMonths: [6, 36],
  redeemMinTotal: [100, 1000000],
  redeemCapPct: [5, 40],
  minPoints: [1, 500],
  maxDiscountShareOfMarkup: [0.1, 0.8],
  refundMinValidityDays: [7, 90],
  welcomeBonus: [0, 1000],
  anniversaryBonus: [0, 2000],
  milestoneBonus: [0, 10000],
  milestoneCount: [0, 12],
  topUpPct: [0, 3],
  topUpCap: [0, 10000],
  topUpSlabCount: [0, 6],
  campaignMultiplier: [1.1, 5],
} as const;

/** Bonus keys. Unique per org on RewardTransaction, which makes each bonus once-only. */
export const BONUS_KEY = {
  welcome: "WELCOME",
  milestone: (threshold: number) => `MILESTONE:${threshold}`,
  anniversary: (year: number) => `ANNIVERSARY:${year}`,
  /** One top-up bonus per wallet top-up. */
  topUp: (walletTransactionId: string) => `TOPUP:${walletTransactionId}`,
} as const;
