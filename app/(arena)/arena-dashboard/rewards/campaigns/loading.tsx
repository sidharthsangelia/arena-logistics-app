import { CampaignsHeader, CampaignsTableSkeleton } from "@/components/rewards/admin/CampaignsList";

export default function Loading() {
  return (
    <div className="mx-auto max-w-7xl px-6 py-8">
      <CampaignsHeader />
      <CampaignsTableSkeleton />
    </div>
  );
}
