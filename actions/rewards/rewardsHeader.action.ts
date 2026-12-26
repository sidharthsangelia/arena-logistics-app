"use server";

import * as Sentry from "@sentry/nextjs";

import { requireOrg } from "@/utils/auth-helper";
import { rewardsActiveFor } from "@/lib/rewards/flags";
import { getRewardsCompact, readRewardsPoints } from "@/lib/rewards/queries";

/**
 * The header points chip's two reads: the balance (on a wallet change, on
 * returning to the tab) and the fuller card (on opening the chip). Both read
 * the database directly, so a just-unlocked or just-spent point shows at once.
 */
export async function refreshRewardsPointsAction() {
  try {
    const org = await requireOrg();
    if (!rewardsActiveFor(org)) return { ok: false as const };
    return { ok: true as const, ...(await readRewardsPoints(org.id)) };
  } catch (error) {
    Sentry.captureException(error, { tags: { action: "refreshRewardsPoints" } });
    return { ok: false as const };
  }
}

export async function getRewardsHeaderCardAction() {
  try {
    const org = await requireOrg();
    if (!rewardsActiveFor(org)) return { ok: false as const };
    return { ok: true as const, card: await getRewardsCompact(org) };
  } catch (error) {
    Sentry.captureException(error, { tags: { action: "getRewardsHeaderCard" } });
    return { ok: false as const };
  }
}
