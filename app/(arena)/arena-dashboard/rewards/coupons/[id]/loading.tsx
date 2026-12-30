import { CouponDetailSkeleton } from "@/components/rewards/admin/CouponDetail";

export default function Loading() {
  return (
    <div className="mx-auto max-w-5xl px-6 py-8 v2:lg:px-8">
      <CouponDetailSkeleton />
    </div>
  );
}
