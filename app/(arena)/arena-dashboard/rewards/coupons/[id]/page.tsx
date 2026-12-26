import { notFound, redirect } from "next/navigation";

import { getArenaAuth } from "@/utils/arena-auth";
import { getCouponForAdmin } from "@/lib/rewards/couponAdmin";
import { CouponDetailView } from "@/components/rewards/admin/CouponDetail";

export const metadata = { title: "Coupon" };

export default async function CouponPage({ params }: { params: Promise<{ id: string }> }) {
  const { isArenaAdmin } = await getArenaAuth();
  if (!isArenaAdmin) redirect("/arena-dashboard");

  const { id } = await params;
  const detail = await getCouponForAdmin(id);
  if (!detail) notFound();

  return (
    <div className="mx-auto max-w-5xl px-6 py-8 v2:lg:px-8">
      <CouponDetailView d={detail} />
    </div>
  );
}
