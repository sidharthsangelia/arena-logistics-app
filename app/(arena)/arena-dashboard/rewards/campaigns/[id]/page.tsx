import { notFound, redirect } from "next/navigation";

import { getArenaAuth } from "@/utils/arena-auth";
import { getCampaignForAdmin } from "@/lib/rewards/campaignAdmin";
import { getRewardsConfig } from "@/lib/rewards/liveConfig";
import { CampaignDetailView } from "@/components/rewards/admin/CampaignDetail";

export const metadata = { title: "Campaign" };

export default async function CampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const { isArenaAdmin } = await getArenaAuth();
  if (!isArenaAdmin) redirect("/arena-dashboard");

  const { id } = await params;
  const config = await getRewardsConfig();
  const detail = await getCampaignForAdmin(id, new Map(config.tiers.map((t) => [t.key, t.name])));
  if (!detail) notFound();

  return (
    <div className="mx-auto max-w-5xl px-6 py-8 v2:lg:px-8">
      <CampaignDetailView d={detail} />
    </div>
  );
}
