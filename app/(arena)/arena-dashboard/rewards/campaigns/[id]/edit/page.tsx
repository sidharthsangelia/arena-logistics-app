import { notFound, redirect } from "next/navigation";

import { getArenaAuth } from "@/utils/arena-auth";
import { campaignToForm } from "@/lib/rewards/campaignAdmin";
import { getRewardsConfig } from "@/lib/rewards/liveConfig";
import { CampaignForm } from "@/components/rewards/admin/CampaignForm";

export const metadata = { title: "Edit campaign" };

export default async function EditCampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const { isArenaAdmin } = await getArenaAuth();
  if (!isArenaAdmin) redirect("/arena-dashboard");

  const { id } = await params;
  const [form, config] = await Promise.all([campaignToForm(id), getRewardsConfig()]);
  if (!form) notFound();

  return (
    <div className="mx-auto max-w-3xl px-6 py-8 v2:lg:px-8">
      <h1 className="mb-1 text-2xl font-bold tracking-tight v2:text-title v2:font-semibold v2:tracking-[-0.015em]">Edit campaign</h1>
      <p className="mb-6 text-sm text-muted-foreground">
        Saving asks you to confirm it is you. Bookings already made keep the points they were given.
      </p>
      <CampaignForm
        campaignId={id}
        initial={form}
        tiers={config.tiers.map((t) => ({ key: t.key, name: t.name }))}
        campaignMaxPct={config.campaignMaxPct}
      />
    </div>
  );
}
