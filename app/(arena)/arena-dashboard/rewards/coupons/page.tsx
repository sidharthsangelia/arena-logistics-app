import { Suspense } from "react";
import { redirect } from "next/navigation";

import { getArenaAuth } from "@/utils/arena-auth";
import { listCouponsForAdmin } from "@/lib/rewards/couponAdmin";
import { rewardsCouponsSwitchOn } from "@/lib/rewards/switch";
import { CouponsHeader, CouponsTable, CouponsTableSkeleton } from "@/components/rewards/admin/CouponsList";

export const metadata = { title: "Coupons" };

/**
 * Every coupon, with what it has given away. Money material (rewardsSystem.md
 * 17), so admins only. The check here is not redundant with proxy.ts: proxy
 * is an optimistic redirect, and every action re-checks besides.
 */
export default async function CouponsPage() {
  const { isArenaAdmin } = await getArenaAuth();
  if (!isArenaAdmin) redirect("/arena-dashboard");

  return (
    <div className="mx-auto max-w-7xl px-6 py-8 v2:max-w-none v2:lg:px-8">
      <CouponsHeader couponsLive={rewardsCouponsSwitchOn()} />
      <Suspense fallback={<CouponsTableSkeleton />}>
        <Rows />
      </Suspense>
    </div>
  );
}

async function Rows() {
  return <CouponsTable rows={await listCouponsForAdmin()} />;
}
