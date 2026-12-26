/**
 * lib/inngest/functions/rewardsWeekly.ts
 *
 * The weekly rewards summary email (rewardsSystem.md section 14), Monday
 * 09:00 IST. Points unlocking is not emailed one by one; this rolls up the
 * week instead. Only orgs whose points moved this week are written to, so a
 * quiet account gets no mail.
 */

import { prisma } from "@/utils/db";
import { RewardTxnStatus, RewardTxnType } from "@/generated/prisma";
import { rewardsEnabled } from "@/lib/rewards/flags";
import { BATCH_TYPES } from "@/lib/rewards/ledger";
import { sendWeeklySummary } from "@/lib/rewards/notify";

import { inngest } from "../client";

export const rewardsWeekly = inngest.createFunction(
  {
    id: "rewards-weekly-summary",
    name: "Rewards: weekly summary email",
    triggers: [{ cron: "TZ=Asia/Kolkata 0 9 * * 1" }],
    concurrency: [{ limit: 1 }],
    retries: 1,
  },
  async ({ step }) => {
    if (!rewardsEnabled()) return { skipped: "rewards are off" };

    const orgs = await step.run("find-active-orgs", async () => {
      const since = new Date(Date.now() - 7 * 86_400_000);
      const [vested, earned, used] = await Promise.all([
        prisma.rewardTransaction.groupBy({
          by: ["orgId"],
          where: { type: RewardTxnType.EARN, vestedAt: { gte: since } },
          _sum: { points: true },
        }),
        prisma.rewardTransaction.groupBy({
          by: ["orgId"],
          where: { type: RewardTxnType.EARN, status: RewardTxnStatus.PENDING, createdAt: { gte: since } },
          _sum: { points: true },
        }),
        prisma.rewardTransaction.groupBy({
          by: ["orgId"],
          where: { type: RewardTxnType.REDEEM, status: RewardTxnStatus.CONSUMED, createdAt: { gte: since } },
          _sum: { points: true },
        }),
      ]);
      const by = new Map<string, { unlocked: number; earnedPending: number; used: number }>();
      const get = (id: string) => by.get(id) ?? (by.set(id, { unlocked: 0, earnedPending: 0, used: 0 }), by.get(id)!);
      for (const r of vested) get(r.orgId).unlocked = r._sum.points ?? 0;
      for (const r of earned) get(r.orgId).earnedPending = r._sum.points ?? 0;
      for (const r of used) get(r.orgId).used = r._sum.points ?? 0;
      return [...by.entries()].map(([orgId, v]) => ({ orgId, ...v }));
    });

    // One step per batch of 25, so a retry resends nothing already sent.
    let sent = 0;
    for (let i = 0; i < orgs.length; i += 25) {
      sent += await step.run(`send-${i}`, async () => {
        let n = 0;
        const soon = new Date(Date.now() + 30 * 86_400_000);
        for (const o of orgs.slice(i, i + 25)) {
          const [account, expiring] = await Promise.all([
            prisma.rewardAccount.findUnique({ where: { orgId: o.orgId }, select: { availablePoints: true } }),
            prisma.rewardTransaction.aggregate({
              where: { orgId: o.orgId, status: RewardTxnStatus.AVAILABLE, type: { in: BATCH_TYPES }, remainingPoints: { gt: 0 }, expiresAt: { lte: soon } },
              _sum: { remainingPoints: true },
              _min: { expiresAt: true },
            }),
          ]);
          await sendWeeklySummary({
            ...o,
            available: account?.availablePoints ?? 0,
            expiringSoon:
              (expiring._sum.remainingPoints ?? 0) > 0 && expiring._min.expiresAt
                ? { points: expiring._sum.remainingPoints ?? 0, firstDate: expiring._min.expiresAt }
                : null,
          });
          n += 1;
        }
        return n;
      });
    }
    return { sent };
  },
);
