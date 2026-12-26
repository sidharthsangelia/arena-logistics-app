/**
 * lib/inngest/functions/rewardsMonthly.ts
 *
 * The monthly loyalty score run (rewardsSystem.md section 5.3), 02:30 IST on
 * the 1st: every org is scored for the month that just ended, tiers move up at
 * once and down only after the grace, a snapshot is written per org, and
 * changes are notified.
 *
 * Only while REWARDS_TIERS_ENABLED is on. Idempotent per month (a snapshot is
 * unique on org and month), so a retry or a manual re-run is safe.
 */

import { rewardsTiersSwitchOn } from "@/lib/rewards/flags";
import { getRewardsConfig } from "@/lib/rewards/liveConfig";
import { runMonthlyScores } from "@/lib/rewards/tiers";

import { inngest } from "../client";

export const rewardsMonthly = inngest.createFunction(
  {
    id: "rewards-monthly-scores",
    name: "Rewards: monthly loyalty score and tiers",
    triggers: [{ cron: "TZ=Asia/Kolkata 30 2 1 * *" }],
    concurrency: [{ limit: 1 }],
    retries: 2,
  },
  async ({ step }) => {
    if (!rewardsTiersSwitchOn()) return { skipped: "tiers are off" };
    return step.run("score-and-tier", async () => runMonthlyScores(await getRewardsConfig()));
  },
);
