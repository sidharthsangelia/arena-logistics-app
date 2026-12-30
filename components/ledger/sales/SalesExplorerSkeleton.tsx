/**
 * The Shipments tab before the route has resolved: the same rows of filters,
 * cards and table as SalesExplorer, so the swap moves nothing.
 */

import { Skeleton } from "@/components/ui/skeleton";

import { KpiCard } from "../KpiCard";

const TOTAL_LABELS = ["Revenue (ex GST)", "Vendor cost (ex GST)", "Gross margin", "Margin %"];

export function SalesExplorerSkeleton() {
  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Skeleton className="h-9 w-[170px]" />
          <Skeleton className="h-9 w-[150px]" />
          <Skeleton className="h-9 w-[150px]" />
          <Skeleton className="h-9 w-[190px]" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Skeleton className="h-9 w-full sm:w-64" />
          <Skeleton className="h-9 w-[190px]" />
          <Skeleton className="h-9 w-[180px]" />
          <Skeleton className="h-9 w-[160px]" />
          <Skeleton className="h-9 w-[170px]" />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {TOTAL_LABELS.map((l) => (
          <KpiCard key={l} label={l} loading />
        ))}
      </div>
      <div className="space-y-2 rounded-md border p-3">
        {Array.from({ length: 10 }).map((_, i) => (
          <Skeleton key={i} className="h-9 w-full" />
        ))}
      </div>
    </div>
  );
}
