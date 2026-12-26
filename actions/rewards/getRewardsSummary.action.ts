"use server";

import * as Sentry from "@sentry/nextjs";

import { requireOrg } from "@/utils/auth-helper";
import { rewardsActiveFor } from "@/lib/rewards/flags";
import { getRewardsSummary } from "@/lib/rewards/queries";
import type { RewardsSummaryResult } from "@/lib/rewards/types";

/**
 * The signed-in org's points, for the wallet page's Rewards tab. Read only:
 * points are spent on the booking review step (createShipment.action.ts).
 */
export async function getRewardsSummaryAction(): Promise<RewardsSummaryResult> {
  const org = await requireOrg();
  if (!rewardsActiveFor(org)) return { enabled: false };

  try {
    return { enabled: true, summary: await getRewardsSummary(org) };
  } catch (error) {
    Sentry.captureException(error, { tags: { action: "getRewardsSummary" }, extra: { orgId: org.id } });
    throw new Error("Could not load your rewards. Please try again.");
  }
}
