import { LiabilityReportView, OverviewHeader } from "@/components/rewards/admin/LiabilityReport";
import { REWARDS_CONFIG } from "@/lib/rewards/config";
import { rewardsTiersSwitchOn } from "@/lib/rewards/switch";

export default function RewardsOverviewLoading() {
  return (
    <div className="mx-auto max-w-7xl px-6 py-8 v2:max-w-none v2:lg:px-8">
      <OverviewHeader />
      <LiabilityReportView report={null} tiersOn={rewardsTiersSwitchOn()} tierCount={REWARDS_CONFIG.tiers.length} />
    </div>
  );
}
