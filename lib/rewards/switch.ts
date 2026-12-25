/**
 * lib/rewards/switch.ts
 *
 * Is the rewards program switched on in this deployment? Env only, no other
 * imports, so the help content (lib/help/content) can read it without pulling
 * in Sentry or Prisma. Everything else should use ./flags.ts, which wraps this
 * and reports a misconfiguration.
 */

import "server-only";

export function rewardsProgramStartRaw(): Date | null {
  const raw = process.env.REWARDS_PROGRAM_START?.trim();
  if (!raw) return null;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** REWARDS_ENABLED=true and a valid REWARDS_PROGRAM_START. */
export function rewardsSwitchOn(): boolean {
  return process.env.REWARDS_ENABLED === "true" && rewardsProgramStartRaw() !== null;
}

/**
 * Points can be spent at checkout: the program is on AND
 * REWARDS_REDEMPTION_ENABLED=true. A separate switch because spending changes
 * the money on the tax invoice, which waits on CA sign-off (section 21), while
 * earning does not.
 */
export function rewardsRedemptionSwitchOn(): boolean {
  return rewardsSwitchOn() && process.env.REWARDS_REDEMPTION_ENABLED === "true";
}

/**
 * Coupons can be used at checkout: the program is on AND
 * REWARDS_COUPONS_ENABLED=true. Percent off coupons print a discount on the
 * tax invoice, so like redemption this waits on CA sign-off.
 */
export function rewardsCouponsSwitchOn(): boolean {
  return rewardsSwitchOn() && process.env.REWARDS_COUPONS_ENABLED === "true";
}

/**
 * Loyalty tiers drive the earn rate and expiry (phase 4): the program is on AND
 * REWARDS_TIERS_ENABLED=true. Off, everyone earns at the single interim rate.
 * Separate because the tier numbers wait on management (section 21).
 */
export function rewardsTiersSwitchOn(): boolean {
  return rewardsSwitchOn() && process.env.REWARDS_TIERS_ENABLED === "true";
}

/**
 * Wallet top-ups earn a bonus (phase 6): the program is on AND
 * REWARDS_TOPUP_BONUS_ENABLED=true. Its slabs also wait on management.
 */
export function rewardsTopUpBonusSwitchOn(): boolean {
  return rewardsSwitchOn() && process.env.REWARDS_TOPUP_BONUS_ENABLED === "true";
}
