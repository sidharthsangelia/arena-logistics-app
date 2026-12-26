import { Suspense } from "react";
import { redirect } from "next/navigation";

import { getArenaAuth } from "@/utils/arena-auth";
import { listCampaignsForAdmin } from "@/lib/rewards/campaignAdmin";
import { getRewardsConfig } from "@/lib/rewards/liveConfig";
import { CampaignsHeader, CampaignsTable, CampaignsTableSkeleton } from "@/components/rewards/admin/CampaignsList";

export const metadata = { title: "Campaigns" };

/** Every campaign, with what it has added. Money material (rewardsSystem.md 17), so admins only. */
export default async function CampaignsPage() {
  const { isArenaAdmin } = await getArenaAuth();
  if (!isArenaAdmin) redirect("/arena-dashboard");

  return (
    <div className="mx-auto max-w-7xl px-6 py-8 v2:max-w-none v2:lg:px-8">
      <CampaignsHeader />
      <Suspense fallback={<CampaignsTableSkeleton />}>
        <Rows />
      </Suspense>
    </div>
  );
}

async function Rows() {
  const config = await getRewardsConfig();
  const rows = await listCampaignsForAdmin(new Map(config.tiers.map((t) => [t.key, t.name])));
  return <CampaignsTable rows={rows} />;
}
