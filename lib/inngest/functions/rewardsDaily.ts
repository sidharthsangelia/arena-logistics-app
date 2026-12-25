/**
 * lib/inngest/functions/rewardsDaily.ts
 *
 * The rewards program's daily housekeeping (rewardsSystem.md section 16),
 * 03:15 IST, after the day has turned in India.
 *
 *   expire       AVAILABLE batches past their date become EXPIRED.
 *   resync       Earn rows whose shipment moved without a sync call (a missed
 *                hook, a crash between commit and sync) are brought in line.
 *                This is why the hooks can run after commit without risk.
 *   welcome      Orgs whose welcome bonus waited on KYC numbers get it once
 *                the numbers are in.
 *   anniversary  The yearly bonus on the anniversary of the first delivery.
 *   reconcile    Cached balances against the ledger. Reports to Sentry, never
 *                corrects.
 *   expiring     Orgs with points expiring in 30 days are told once per date.
 *   topup        Pending top-up bonuses whose org has now booked enough unlock.
 *
 * Every step is idempotent, so a retry or a manual re-run is safe.
 */

import * as Sentry from "@sentry/nextjs";

import { prisma } from "@/utils/db";
import { rewardsEnabled } from "@/lib/rewards/flags";
import {
  expireDueBatches,
  findLedgerMismatches,
  findOrgsAwaitingWelcome,
  findExpiringSoon,
  findOutOfStepShipments,
  grantAnniversaryIfDue,
  grantDeliveryBonuses,
  syncShipmentRewards,
  unlockTopUpBonuses,
} from "@/lib/rewards/ledger";
import { notifyPointsExpiring } from "@/lib/rewards/notify";
import { pruneCodeAttempts } from "@/lib/rewards/couponLedger";

import { inngest } from "../client";

export const rewardsDaily = inngest.createFunction(
  {
    id: "rewards-daily",
    name: "Rewards: expiry, catch-up, bonuses and reconciliation",
    triggers: [{ cron: "TZ=Asia/Kolkata 15 3 * * *" }],
    concurrency: [{ limit: 1 }],
    retries: 2,
  },

  async ({ step }) => {
    if (!rewardsEnabled()) return { skipped: "rewards are off" };

    const expiredPoints = await step.run("expire", () => expireDueBatches());

    const resynced = await step.run("resync", async () => {
      const ids = await findOutOfStepShipments();
      for (const id of ids) await syncShipmentRewards(id);
      return ids.length;
    });

    const welcomeChecked = await step.run("welcome", async () => {
      const orgIds = await findOrgsAwaitingWelcome();
      for (const orgId of orgIds) await grantDeliveryBonuses(orgId);
      return orgIds.length;
    });

    const anniversaries = await step.run("anniversary", async () => {
      const accounts = await prisma.rewardAccount.findMany({ select: { orgId: true } });
      let granted = 0;
      for (const { orgId } of accounts) {
        if ((await grantAnniversaryIfDue(orgId)) === "GRANTED") granted += 1;
      }
      return granted;
    });

    const mismatches = await step.run("reconcile", async () => {
      const found = await findLedgerMismatches();
      if (found.length > 0) {
        Sentry.captureMessage(`Rewards ledger mismatch on ${found.length} account(s)`, {
          level: "error",
          tags: { location: "rewardsDaily.reconcile" },
          extra: { mismatches: found.slice(0, 20) },
        });
      }
      return found.length;
    });

    // Wrong coupon code attempts only matter for an hour.
    const prunedAttempts = await step.run("prune-code-attempts", () => pruneCodeAttempts());

    const expiringNotified = await step.run("expiring-nudges", async () => {
      const rows = await findExpiringSoon(30);
      for (const r of rows) await notifyPointsExpiring({ orgId: r.orgId, points: r.points, firstDate: new Date(r.firstDate) });
      return rows.length;
    });

    const topUpsUnlocked = await step.run("topup-unlock", () => unlockTopUpBonuses());

    return { expiredPoints, resynced, welcomeChecked, anniversaries, mismatches, prunedAttempts, expiringNotified, topUpsUnlocked };
  },
);
