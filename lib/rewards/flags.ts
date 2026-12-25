/**
 * lib/rewards/flags.ts
 *
 * The rewards program's environment switches. Server only.
 *
 *   REWARDS_ENABLED=true              Turns the program on (rewardsSystem.md 22).
 *   REWARDS_PROGRAM_START=2027-01-01  ISO date. Required when enabled; the
 *                                     program stays off without it. Milestones
 *                                     already behind an org on this date are
 *                                     not paid (see milestonesDue).
 *   REWARDS_EXCLUDED_ORG_IDS=a,b      DB org ids that never earn (test orgs).
 *                                     Arena's own org is always excluded.
 *   REWARDS_IDENTITY_HMAC_SECRET=...  Pepper for identity hashes. Without it,
 *                                     welcome and anniversary bonuses wait.
 *   REWARDS_REDEMPTION_ENABLED=true   Points can be spent at checkout (phase 2).
 *                                     Needs REWARDS_ENABLED too. Separate
 *                                     because it changes invoice money, which
 *                                     waits on CA sign-off.
 *   REWARDS_COUPONS_ENABLED=true      Coupons at checkout (phase 3). Needs
 *                                     REWARDS_ENABLED too. Percent off
 *                                     coupons change invoice money, so this
 *                                     also waits on CA sign-off. Admins can
 *                                     create coupons while it is off.
 *   REWARDS_TIERS_ENABLED=true        Loyalty score and tiers (phase 4). Off,
 *                                     everyone earns at the interim rate.
 *                                     Waits on management's numbers.
 *   REWARDS_TOPUP_BONUS_ENABLED=true  Wallet top-up bonus (phase 6). Also
 *                                     waits on management's numbers.
 *
 * Off means off: no ledger writes, no reward columns written at booking, and
 * no rewards UI anywhere.
 */

import "server-only";

import * as Sentry from "@sentry/nextjs";

import {
  rewardsCouponsSwitchOn,
  rewardsProgramStartRaw,
  rewardsRedemptionSwitchOn,
  rewardsSwitchOn,
  rewardsTiersSwitchOn,
  rewardsTopUpBonusSwitchOn,
} from "./switch";

export { rewardsTiersSwitchOn, rewardsTopUpBonusSwitchOn };

export function rewardsProgramStart(): Date | null {
  return rewardsProgramStartRaw();
}

let warnedMissingStart = false;

export function rewardsEnabled(): boolean {
  if (process.env.REWARDS_ENABLED !== "true") return false;
  if (rewardsSwitchOn()) return true;

  if (!warnedMissingStart) {
    warnedMissingStart = true;
    Sentry.captureMessage("REWARDS_ENABLED is true but REWARDS_PROGRAM_START is missing or invalid; rewards stay off.", {
      level: "warning",
    });
  }
  return false;
}

function excludedOrgIds(): Set<string> {
  return new Set(
    (process.env.REWARDS_EXCLUDED_ORG_IDS ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
}

/** Arena's own org (matched by Clerk id, as utils/arena-auth.ts does) and listed test orgs. */
export function isRewardsExcludedOrg(org: { id: string; clerkOrgId?: string | null }): boolean {
  const arenaClerkOrgId = process.env.ARENA_ORG_ID;
  if (arenaClerkOrgId && org.clerkOrgId === arenaClerkOrgId) return true;
  return excludedOrgIds().has(org.id);
}

/** True when this org takes part right now. */
export function rewardsActiveFor(org: { id: string; clerkOrgId?: string | null }): boolean {
  return rewardsEnabled() && !isRewardsExcludedOrg(org);
}

/** True when this org may spend points at checkout right now. */
export function rewardsRedemptionActiveFor(org: { id: string; clerkOrgId?: string | null }): boolean {
  return rewardsActiveFor(org) && rewardsRedemptionSwitchOn();
}

/** True when this org may use coupons at checkout right now. */
export function rewardsCouponsActiveFor(org: { id: string; clerkOrgId?: string | null }): boolean {
  return rewardsActiveFor(org) && rewardsCouponsSwitchOn();
}

/** True when this org's top-ups earn a bonus right now. */
export function rewardsTopUpBonusActiveFor(org: { id: string; clerkOrgId?: string | null }): boolean {
  return rewardsActiveFor(org) && rewardsTopUpBonusSwitchOn();
}

export function rewardsIdentitySecret(): string | null {
  const secret = process.env.REWARDS_IDENTITY_HMAC_SECRET?.trim();
  return secret && secret.length >= 16 ? secret : null;
}
