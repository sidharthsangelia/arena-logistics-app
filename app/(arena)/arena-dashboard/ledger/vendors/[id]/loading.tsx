import { Skeleton } from "@/components/ui/skeleton";
import { KpiCard } from "@/components/ledger/KpiCard";

export default function Loading() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-5 w-24" />
      <Skeleton className="h-7 w-48" />
      <div className="space-y-6">
        <div className="flex h-9 items-center gap-2">
          <Skeleton className="h-5 w-28" />
          <Skeleton className="ml-auto h-8 w-64" />
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {["We owe", "Due in the next 7 days", "Overdue", "Paid"].map((l) => (
            <KpiCard key={l} label={l} loading />
          ))}
        </div>
        <Skeleton className="h-64 w-full" />
      </div>
    </div>
  );
}
