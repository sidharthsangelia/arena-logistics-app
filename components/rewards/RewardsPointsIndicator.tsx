// Server half of the header points chip, beside the wallet chip. Renders
// nothing while the program is off or the org takes no part (Arena's own,
// test orgs), so the header is exactly as it was for them.

import { auth } from "@clerk/nextjs/server";

import { rewardsActiveFor, rewardsRedemptionActiveFor } from "@/lib/rewards/flags";
import { readRewardsPoints } from "@/lib/rewards/queries";
import { Skeleton } from "@/components/ui/skeleton";

import { RewardsPointsChip } from "./RewardsPointsChip";

export async function RewardsPointsIndicator({ orgId }: { orgId: string }) {
  const { orgId: clerkOrgId } = await auth();
  if (!rewardsActiveFor({ id: orgId, clerkOrgId })) return null;

  const points = await readRewardsPoints(orgId).catch(() => null);
  if (!points) return null;

  return <RewardsPointsChip key={`${points.available}:${points.pending}`} orgId={orgId} available={points.available} pending={points.pending} canRedeem={rewardsRedemptionActiveFor({ id: orgId, clerkOrgId })} />;
}

/** Same footprint as the chip, so the header does not shift when it lands. */
export function RewardsPointsIndicatorSkeleton() {
  return <Skeleton className="h-7 w-20" />;
}
