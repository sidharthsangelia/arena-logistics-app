import { notFound, redirect } from "next/navigation";

import { getArenaAuth } from "@/utils/arena-auth";
import { couponToForm, getCouponForAdmin } from "@/lib/rewards/couponAdmin";
import { CouponForm } from "@/components/rewards/admin/CouponForm";

export const metadata = { title: "Edit coupon" };

export default async function EditCouponPage({ params }: { params: Promise<{ id: string }> }) {
  const { isArenaAdmin } = await getArenaAuth();
  if (!isArenaAdmin) redirect("/arena-dashboard");

  const { id } = await params;
  const detail = await getCouponForAdmin(id);
  if (!detail) notFound();

  return (
    <div className="mx-auto max-w-3xl px-6 py-8 v2:lg:px-8">
      <h1 className="mb-1 text-2xl font-bold tracking-tight v2:text-title v2:font-semibold v2:tracking-[-0.015em]">Edit coupon</h1>
      <p className="mb-6 text-sm text-muted-foreground">Saving asks you to confirm it is you.</p>
      <CouponForm couponId={id} initial={couponToForm(detail.coupon)} locked={detail.everUsed} />
    </div>
  );
}
