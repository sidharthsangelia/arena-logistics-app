"use server";

/**
 * actions/rewards/adminSettings.action.ts
 *
 * Publish the program's numbers, and simulate a draft first (rewardsSystem.md
 * section 17). Admins only; publishing also needs a Clerk re-verification
 * within 10 minutes (D18). A publish is a new RewardConfigVersion row, never
 * an edit, and is written to RewardAudit with the before and after.
 */

import * as Sentry from "@sentry/nextjs";
import { reverificationError } from "@clerk/nextjs/server";
import { revalidatePath } from "next/cache";

import { prisma } from "@/utils/db";
import { ArenaForbiddenError, getActorName, requireArenaAdmin } from "@/utils/arena-auth";
import { Prisma } from "@/generated/prisma";
import { configFromKnobs, knobsOf, validateKnobs } from "@/lib/rewards/configSchema";
import { getRewardsConfig, invalidateRewardsConfig } from "@/lib/rewards/liveConfig";
import { freshlyVerified, writeRewardAudit } from "@/lib/rewards/adminGuard";
import { simulateConfig, type SimulationResult } from "@/lib/rewards/simulate";

type PublishResult =
  | { ok: true; version: number }
  | { ok: false; message: string; fieldErrors?: Record<string, string> };

export async function publishRewardsConfigAction(input: { knobs: unknown; note?: string | null; basedOn: string }) {
  return Sentry.withScope(async (scope) => {
    scope.setTag("action", "publishRewardsConfig");
    try {
      const admin = await requireArenaAdmin();
      if (!(await freshlyVerified())) return reverificationError("strict");

      const checked = validateKnobs(input.knobs);
      if (!checked.ok) {
        return { ok: false, message: "Some numbers are outside what is allowed. Check the marked fields.", fieldErrors: checked.errors } satisfies PublishResult;
      }

      const live = await getRewardsConfig();
      // Someone else published since this editor loaded: refuse rather than
      // overwrite numbers the admin never saw.
      if (input.basedOn !== live.version) {
        return { ok: false, message: "Someone published new numbers while you were editing. Reload to see them, then make your change again." } satisfies PublishResult;
      }

      const actorName = await getActorName(admin.userId);
      const note = input.note?.trim().slice(0, 300) || null;
      const version = await prisma.$transaction(async (tx) => {
        const last = await tx.rewardConfigVersion.findFirst({ orderBy: { version: "desc" }, select: { version: true } });
        const next = (last?.version ?? 0) + 1;
        await tx.rewardConfigVersion.create({
          data: {
            version: next,
            knobs: checked.knobs as unknown as Prisma.InputJsonValue,
            note,
            publishedByUserId: admin.userId,
            publishedByName: actorName,
          },
        });
        await writeRewardAudit(
          {
            action: "CONFIG_PUBLISHED",
            entityType: "RewardConfig",
            entityId: String(next),
            before: knobsOf(live),
            after: checked.knobs,
            actorUserId: admin.userId,
            actorName,
          },
          tx,
        );
        return next;
      });

      invalidateRewardsConfig();
      revalidatePath("/arena-dashboard/rewards/settings");
      return { ok: true, version } satisfies PublishResult;
    } catch (error) {
      if (error instanceof ArenaForbiddenError) return { ok: false, message: error.message } satisfies PublishResult;
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        return { ok: false, message: "Someone published at the same moment. Reload and try again." } satisfies PublishResult;
      }
      Sentry.captureException(error);
      return { ok: false, message: "Could not publish. Please try again." } satisfies PublishResult;
    }
  });
}

export async function simulateRewardsConfigAction(input: {
  knobs: unknown;
  months: number;
}): Promise<{ ok: true; result: SimulationResult } | { ok: false; message: string; fieldErrors?: Record<string, string> }> {
  return Sentry.withScope(async (scope) => {
    scope.setTag("action", "simulateRewardsConfig");
    try {
      await requireArenaAdmin();
      const checked = validateKnobs(input.knobs);
      if (!checked.ok) return { ok: false, message: "Fix the marked fields to simulate.", fieldErrors: checked.errors };
      const live = await getRewardsConfig();
      const result = await simulateConfig({ draft: configFromKnobs(checked.knobs, "draft"), live, months: Number(input.months) || 6 });
      return { ok: true, result };
    } catch (error) {
      if (error instanceof ArenaForbiddenError) return { ok: false, message: error.message };
      Sentry.captureException(error);
      return { ok: false, message: "Could not run the simulation. Please try again." };
    }
  });
}
