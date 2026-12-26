"use client";

/**
 * The rewards admin sections (rewardsSystem.md 17), as tabs across the top of
 * every /arena-dashboard/rewards page. Rendered by the section's layout, so it
 * stays put while the page under it loads.
 */

import Link from "next/link";
import { usePathname } from "next/navigation";

import { TabIndicator } from "@/components/ui/tab-indicator";
import { cn } from "@/lib/utils";

const TABS = [
  { href: "/arena-dashboard/rewards", label: "Overview", exact: true },
  { href: "/arena-dashboard/rewards/settings", label: "Settings" },
  { href: "/arena-dashboard/rewards/campaigns", label: "Campaigns" },
  { href: "/arena-dashboard/rewards/coupons", label: "Coupons" },
];

export function RewardsAdminNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Rewards sections" className="group/tabs relative flex gap-1 border-b">
      {TABS.map((t) => {
        const active = t.exact ? pathname === t.href : pathname.startsWith(t.href);
        return (
          <Link
            key={t.href}
            href={t.href}
            data-active={active}
            aria-current={active ? "page" : undefined}
            className={cn(
              "-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors",
              active ? "border-primary text-foreground v2:group-data-[indicator=on]/tabs:border-transparent" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t.label}
          </Link>
        );
      })}
      <TabIndicator className="-bottom-px" />
    </nav>
  );
}
