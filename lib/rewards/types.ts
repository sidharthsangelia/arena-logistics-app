/**
 * lib/rewards/types.ts
 *
 * Shapes shared between the server read model (./queries.ts) and the rewards
 * components. Plain module: never a "use server" file, which Next 16 forbids
 * from exporting types.
 */

import type { CouponOffer } from "./coupons";

export type RewardLedgerType =
  | "EARN"
  | "WELCOME_BONUS"
  | "MILESTONE_BONUS"
  | "ANNIVERSARY_BONUS"
  | "TOPUP_BONUS"
  | "COUPON_BONUS"
  | "REDEEM"
  | "REDEEM_REFUND"
  | "EXPIRE"
  | "VOID"
  | "ADJUSTMENT_CREDIT"
  | "ADJUSTMENT_DEBIT";

export type RewardLedgerStatus = "PENDING" | "AVAILABLE" | "CONSUMED" | "EXPIRED" | "VOIDED";

export interface RewardsLedgerRow {
  id: string;
  type: RewardLedgerType;
  status: RewardLedgerStatus;
  points: number;
  notes: string | null;
  createdAt: string;
  expiresAt: string | null;
  shipmentId: string | null;
  shipmentNumber: string | null;
  /** The member who spent the points, on redemptions (D12). */
  byName: string | null;
  /** On an earn: how many of its points a bonus points coupon added. */
  couponBonus: number | null;
  /** On an earn: how many of its points a campaign added. */
  campaignBonus: number | null;
}

/** The tier card (section 5.4). Never the score, factors or weights (D4). */
export interface RewardsTierCard {
  name: string;
  /** The rate in this tier, pay at hub factor included, percent. */
  earnPct: number;
  expiryMonths: number;
  pinned: boolean;
  /** False until the first monthly run has scored this org. */
  scored: boolean;
  next: { name: string; earnPct: number } | null;
  /** 0..1, for the bar. Null at the top tier or before the first run. */
  progress: number | null;
  /** The bar in words, e.g. "You are about halfway to Gold". */
  progressPhrase: string | null;
  hints: string[];
  /** "Ship with us before 1 March to keep Gold." */
  downgradeWarning: string | null;
  /** Monthly runs below a tier before it drops. */
  graceMonths: number;
  /** Every tier, for the explainer. */
  ladder: { name: string; earnPct: number; expiryMonths: number }[];
}

/** The live numbers the explainer prints, so it matches what the ledger pays. */
export interface RewardsRules {
  milestones: { threshold: number; points: number }[];
  welcomeBonus: number;
  anniversaryBonus: number;
  maxPointsPerShipment: number;
  payAtHubMultiplier: number;
  redeem: {
    domestic: { minTotal: number; capPct: number };
    international: { minTotal: number; capPct: number };
    minPoints: number;
  };
}

export interface RewardsSummary {
  available: number;
  pending: number;
  lifetimeEarned: number;
  lifetimeExpired: number;
  /** The rate this org earns at now, percent, pay at hub factor included. */
  earnPct: number;
  payAtHub: boolean;
  expiryMonths: number;
  /** Points can be spent at checkout in this deployment (REWARDS_REDEMPTION_ENABLED). */
  canRedeem: boolean;
  /** Null while tiers are switched off (REWARDS_TIERS_ENABLED). */
  tier: RewardsTierCard | null;
  /** A live campaign boosting this org's bookings, for the banner. */
  campaign: { name: string; bannerText: string | null; multiplier: number; lastDay: string } | null;
  /**
   * The latest moment worth a short confetti burst (section 18.4): a tier up,
   * milestone, welcome or anniversary bonus in the last 14 days. The client
   * fires once per id.
   */
  celebrate: { id: string; title: string } | null;
  rules: RewardsRules;
  /**
   * Assigned and auto-applied coupons this org can use now (section 18.1).
   * Null when coupons are switched off in this deployment.
   */
  offers: CouponOffer[] | null;
  pendingItems: {
    id: string;
    points: number;
    shipmentId: string;
    shipmentNumber: string;
    reason: string;
  }[];
  expiringSoon: { points: number; firstDate: string } | null;
  milestones: {
    delivered: number;
    next: { threshold: number; points: number } | null;
    previousThreshold: number;
  };
  welcome: {
    /** NOT_YET: no delivered booking since launch. PROCESSING: due, being granted. */
    state: "GRANTED" | "NEEDS_KYC" | "PROCESSING" | "NOT_YET";
    points: number;
  };
  recent: RewardsLedgerRow[];
}

export type RewardsSummaryResult =
  | { enabled: false }
  | { enabled: true; summary: RewardsSummary };
