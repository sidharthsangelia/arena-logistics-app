import { redirect } from "next/navigation";

import { getArenaAuth } from "@/utils/arena-auth";
import { CouponForm } from "@/components/rewards/admin/CouponForm";
import { EMPTY_COUPON_FORM } from "@/lib/rewards/coupons";

export const metadata = { title: "New coupon" };

export default async function NewCouponPage() {
  const { isArenaAdmin } = await getArenaAuth();
  if (!isArenaAdmin) redirect("/arena-dashboard");

  return (
    <div className="mx-auto max-w-3xl px-6 py-8 v2:lg:px-8">
      <h1 className="mb-1 text-2xl font-bold tracking-tight v2:text-title v2:font-semibold v2:tracking-[-0.015em]">New coupon</h1>
      <p className="mb-6 text-sm text-muted-foreground">
        Saving asks you to confirm it is you, because a coupon gives money away.
      </p>
      <CouponForm initial={EMPTY_COUPON_FORM} />
    </div>
  );
}
