/**
 * lib/rewards/liveConfig.ts
 *
 * The program's numbers as they are right now: the highest published
 * RewardConfigVersion, or the code defaults in ./config.ts when nothing has
 * been published. Server only.
 *
 * Read on every booking and every ledger write, so it is held in memory for
 * CACHE_MS per server instance. A publish clears this instance's copy at once;
 * other instances pick it up within CACHE_MS. That lag is fine for numbers
 * that change a few times a year, and every ledger row records the version it
 * used, so nothing is ever ambiguous afterwards.
 *
 * A stored version that no longer passes validation (bounds tightened in code
 * after it was published) is ignored and reported, and the defaults apply.
 */

import "server-only";

import * as Sentry from "@sentry/nextjs";

import { prisma } from "@/utils/db";

import { REWARDS_CONFIG, type RewardsConfig } from "./config";
import { configFromKnobs, publishedVersionLabel, validateKnobs } from "./configSchema";

const CACHE_MS = 60_000;

let cached: { config: RewardsConfig; at: number } | null = null;
let inflight: Promise<RewardsConfig> | null = null;

async function load(): Promise<RewardsConfig> {
  const row = await prisma.rewardConfigVersion.findFirst({
    orderBy: { version: "desc" },
    select: { version: true, knobs: true },
  });
  if (!row) return REWARDS_CONFIG;

  const checked = validateKnobs(row.knobs);
  if (!checked.ok) {
    Sentry.captureMessage("Published rewards config fails validation; using the code defaults", {
      level: "error",
      extra: { version: row.version, errors: checked.errors },
    });
    return REWARDS_CONFIG;
  }
  return configFromKnobs(checked.knobs, publishedVersionLabel(row.version));
}

export async function getRewardsConfig(): Promise<RewardsConfig> {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.config;
  if (!inflight) {
    inflight = load()
      .then((config) => {
        cached = { config, at: Date.now() };
        return config;
      })
      .catch((error) => {
        // The table missing (db push not run yet) or the database blinking
        // must not stop bookings: fall back to the defaults, briefly.
        Sentry.captureException(error, { level: "warning", tags: { location: "getRewardsConfig" } });
        cached = { config: cached?.config ?? REWARDS_CONFIG, at: Date.now() - CACHE_MS + 5_000 };
        return cached.config;
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

/** After a publish, so this instance uses the new numbers at once. */
export function invalidateRewardsConfig(): void {
  cached = null;
}
