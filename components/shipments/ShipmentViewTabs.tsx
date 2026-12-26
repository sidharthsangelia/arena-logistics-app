"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

import { Skeleton } from "@/components/ui/skeleton";
import type { ShipmentStatus } from "@/generated/prisma";
import { cn } from "@/lib/utils";

// ---------------------------------------------------------------------------
// The new look's shipment list views (docs/uiUxReview.md 7.4): four tabs in
// place of the stat cards. Each is a link that sets ?status=, so a view can be
// bookmarked and the Status filter in the toolbar always agrees with it. The
// search, sort and page size carry over; the page resets.
//
// Without `counts` the labels are real and only the numbers are skeletons, in
// a box the same size as the loaded number.
// ---------------------------------------------------------------------------

type StatusCounts = Partial<Record<ShipmentStatus, number>>;

const VIEWS: { key: string; label: string; statuses: ShipmentStatus[] }[] = [
  { key: "needs-you", label: "Needs you", statuses: ["DOCUMENTS_PENDING", "CUSTOMS_HOLD", "ON_HOLD"] },
  {
    key: "on-the-way",
    label: "On the way",
    statuses: ["BOOKED", "PROCESSING", "IN_TRANSIT", "OUT_FOR_DELIVERY"],
  },
  { key: "delivered", label: "Delivered", statuses: ["DELIVERED"] },
  { key: "all", label: "All", statuses: [] },
];

function sameSet(a: string[], b: string[]) {
  return a.length === b.length && a.every((s) => b.includes(s));
}

export function ShipmentViewTabs({ counts }: { counts?: StatusCounts }) {
  const pathname = usePathname();
  const sp = useSearchParams();
  const current = (sp.get("status") ?? "").split(",").filter(Boolean);

  const total = counts ? Object.values(counts).reduce((s, n) => s + (n ?? 0), 0) : 0;

  return (
    <nav aria-label="Shipment views" className="flex h-10 items-end gap-6 border-b">
      {VIEWS.map((view) => {
        const active = sameSet(current, view.statuses);
        const next = new URLSearchParams(sp.toString());
        next.delete("page");
        if (view.statuses.length) next.set("status", view.statuses.join(","));
        else next.delete("status");
        const qs = next.toString();
        const count = view.statuses.length
          ? view.statuses.reduce((s, st) => s + (counts?.[st] ?? 0), 0)
          : total;
        const urgent = view.key === "needs-you" && count > 0;

        return (
          <Link
            key={view.key}
            href={qs ? `${pathname}?${qs}` : pathname}
            scroll={false}
            aria-current={active ? "page" : undefined}
            className={cn(
              "-mb-px flex h-10 items-center gap-2 border-b-2 border-transparent text-label font-medium text-muted-foreground transition-colors hover:text-foreground",
              active && "border-primary text-foreground",
            )}
          >
            {view.label}
            {counts ? (
              <span
                className={cn(
                  "inline-flex h-5 min-w-6 items-center justify-center rounded-full bg-muted px-1.5 text-meta tabular-nums text-muted-foreground",
                  urgent && "bg-tone-warning/12 text-tone-warning",
                )}
              >
                {count}
              </span>
            ) : (
              <Skeleton className="h-5 w-6 rounded-full" />
            )}
          </Link>
        );
      })}
    </nav>
  );
}
