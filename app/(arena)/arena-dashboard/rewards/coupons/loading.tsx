import { CouponsHeader, CouponsTableSkeleton } from "@/components/rewards/admin/CouponsList";

/** The page's fixed header, then the same table skeleton its Suspense boundary uses. */
export default function Loading() {
  return (
    <div className="mx-auto max-w-7xl px-6 py-8 v2:max-w-none v2:lg:px-8">
      <CouponsHeader couponsLive={null} />
      <CouponsTableSkeleton />
    </div>
  );
}
