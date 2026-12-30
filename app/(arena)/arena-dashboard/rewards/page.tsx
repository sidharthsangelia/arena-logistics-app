import { Suspense } from "react";
import { redirect } from "next/navigation";

import { getArenaAuth } from "@/utils/arena-auth";
import { getLiabilityReport } from "@/lib/rewards/report";
import { getRewardsConfig } from "@/lib/rewards/liveConfig";
import { rewardsTiersSwitchOn } from "@/lib/rewards/switch";
import { LiabilityReportView, OverviewHeader } from "@/components/rewards/admin/LiabilityReport";

export const metadata = { title: "Rewards" };

/** The liability report: what Arena owes in points and what the program costs (rewardsSystem.md 17). */
export default async function RewardsOverviewPage() {
  const { isArenaAdmin } = await getArenaAuth();
  if (!isArenaAdmin) redirect("/arena-dashboard");
  const tierCount = (await getRewardsConfig()).tiers.length;
  const tiersOn = rewardsTiersSwitchOn();

  return (
    <div className="mx-auto max-w-7xl px-6 py-8 v2:max-w-none v2:lg:px-8">
      <OverviewHeader />
      <Suspense fallback={<LiabilityReportView report={null} tiersOn={tiersOn} tierCount={tierCount} />}>
        <Report tiersOn={tiersOn} tierCount={tierCount} />
      </Suspense>
    </div>
  );
}

async function Report({ tiersOn, tierCount }: { tiersOn: boolean; tierCount: number }) {
  return <LiabilityReportView report={await getLiabilityReport()} tiersOn={tiersOn} tierCount={tierCount} />;
}
