/**
 * One figure on a ledger page. The label is static and renders at once; only
 * the value and its note wait for data, inside boxes of a fixed height so the
 * card does not move when they arrive.
 */

import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export function KpiCard({
  label,
  value,
  note,
  tone = "default",
  loading = false,
}: {
  label: string;
  value?: React.ReactNode;
  note?: React.ReactNode;
  tone?: "default" | "good" | "bad";
  loading?: boolean;
}) {
  return (
    <Card className="gap-0 py-0">
      <CardContent className="p-4">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <div className="mt-1 flex h-8 items-center">
          {loading ? (
            <Skeleton className="h-6 w-28" />
          ) : (
            <span
              className={cn(
                "truncate text-2xl font-semibold tabular-nums tracking-tight",
                tone === "good" && "text-emerald-700 dark:text-emerald-400",
                tone === "bad" && "text-red-700 dark:text-red-400",
              )}
            >
              {value}
            </span>
          )}
        </div>
        <div className="mt-1 flex h-5 items-center text-xs text-muted-foreground">
          {loading ? <Skeleton className="h-3 w-36" /> : <span className="truncate">{note}</span>}
        </div>
      </CardContent>
    </Card>
  );
}
