import { Suspense } from "react";
import { redirect } from "next/navigation";

import { prisma } from "@/utils/db";
import { getArenaAuth } from "@/utils/arena-auth";
import { getRewardsConfig } from "@/lib/rewards/liveConfig";
import { knobsOf } from "@/lib/rewards/configSchema";
import { rewardsTiersSwitchOn } from "@/lib/rewards/switch";
import { SettingsEditor } from "@/components/rewards/admin/SettingsEditor";
import { SettingsHeader, VersionHistory, VersionHistorySkeleton } from "@/components/rewards/admin/SettingsParts";

export const metadata = { title: "Rewards settings" };

/**
 * The program's numbers as a draft, a simulator, and publish (rewardsSystem.md
 * 17 and 20). Money material, so admins only; the publish action checks again
 * and needs a fresh Clerk verification.
 */
export default async function RewardsSettingsPage() {
  const { isArenaAdmin } = await getArenaAuth();
  if (!isArenaAdmin) redirect("/arena-dashboard");

  // Held in memory per instance, so this is not a round trip on most loads.
  const config = await getRewardsConfig();
  const tiersOn = rewardsTiersSwitchOn();

  return (
    <div className="mx-auto max-w-7xl px-6 py-8 v2:max-w-none v2:lg:px-8">
      <SettingsHeader liveVersion={config.version} tiersOn={tiersOn} />
      <SettingsEditor initial={knobsOf(config)} liveVersion={config.version} tiersOn={tiersOn} />
      <Suspense fallback={<VersionHistorySkeleton />}>
        <History />
      </Suspense>
    </div>
  );
}

async function History() {
  const rows = await prisma.rewardConfigVersion
    .findMany({
      orderBy: { version: "desc" },
      take: 50,
      select: { version: true, note: true, publishedByName: true, publishedAt: true },
    })
    // The table missing before db push must not break the page.
    .catch(() => []);
  return <VersionHistory rows={rows.map((r) => ({ ...r, publishedAt: r.publishedAt.toISOString() }))} />;
}
