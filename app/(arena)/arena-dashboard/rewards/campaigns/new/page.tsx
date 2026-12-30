import { redirect } from "next/navigation";

import { getArenaAuth } from "@/utils/arena-auth";
import { getRewardsConfig } from "@/lib/rewards/liveConfig";
import { EMPTY_CAMPAIGN_FORM } from "@/lib/rewards/campaigns";
import { CampaignForm } from "@/components/rewards/admin/CampaignForm";

export const metadata = { title: "New campaign" };

export default async function NewCampaignPage() {
  const { isArenaAdmin } = await getArenaAuth();
  if (!isArenaAdmin) redirect("/arena-dashboard");
  const config = await getRewardsConfig();

  return (
    <div className="mx-auto max-w-3xl px-6 py-8 v2:lg:px-8">
      <h1 className="mb-1 text-2xl font-bold tracking-tight v2:text-title v2:font-semibold v2:tracking-[-0.015em]">New campaign</h1>
      <p className="mb-6 text-sm text-muted-foreground">Saving asks you to confirm it is you, because a campaign gives points away.</p>
      <CampaignForm
        initial={EMPTY_CAMPAIGN_FORM}
        tiers={config.tiers.map((t) => ({ key: t.key, name: t.name }))}
        campaignMaxPct={config.campaignMaxPct}
      />
    </div>
  );
}
