/**
 * lib/rewards/adminGuard.ts
 *
 * Shared checks for the rewards admin actions. Not a "use server" file, so it
 * may export helpers. Server only.
 */

import "server-only";

import { auth } from "@clerk/nextjs/server";

import { prisma } from "@/utils/db";
import type { Prisma } from "@/generated/prisma";

/** True when the caller re-verified with Clerk within the last 10 minutes (D18). */
export async function freshlyVerified(): Promise<boolean> {
  const { has } = await auth();
  return has({ reverification: "strict" });
}

/** Append-only audit (section 17.1). */
export async function writeRewardAudit(entry: {
  action: string;
  entityType: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
  actorUserId: string;
  actorName: string | null;
}, db: Prisma.TransactionClient | typeof prisma = prisma): Promise<void> {
  const json = (v: unknown) => (v === undefined ? undefined : (JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue));
  await db.rewardAudit.create({
    data: {
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      before: json(entry.before),
      after: json(entry.after),
      actorUserId: entry.actorUserId,
      actorName: entry.actorName,
    },
  });
}
