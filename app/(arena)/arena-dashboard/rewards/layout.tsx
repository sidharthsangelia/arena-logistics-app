import { redirect } from "next/navigation";

import { getArenaAuth } from "@/utils/arena-auth";
import { RewardsAdminNav } from "@/components/rewards/admin/RewardsAdminNav";

/**
 * Every rewards admin page: money material (rewardsSystem.md 17), so admins
 * only. Each page and action checks again; this is the shared gate and the
 * section tabs, which stay put while a page below loads.
 */
export default async function RewardsAdminLayout({ children }: { children: React.ReactNode }) {
  const { isArenaAdmin } = await getArenaAuth();
  if (!isArenaAdmin) redirect("/arena-dashboard");
  return (
    <>
      <div className="mx-auto max-w-7xl px-6 pt-6 v2:max-w-none v2:lg:px-8">
        <RewardsAdminNav />
      </div>
      {children}
    </>
  );
}
