import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * Stands in for the review screen while the import loads: the file line, the
 * summary card with its six figures and controls, the tab strip and a table.
 * Shared by loading.tsx and the page's Suspense boundary so the placeholder
 * keeps one shape on the way in.
 */
export function ImportWorkspaceSkeleton() {
  return (
    <div className="space-y-6">
      <Skeleton className="h-5 w-72" />
      <Card>
        <CardContent className="space-y-5 pt-6">
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="space-y-2">
                <Skeleton className="h-4 w-20" />
                <Skeleton className="h-7 w-28" />
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-end gap-3 border-t pt-5">
            <Skeleton className="h-14 w-44" />
            <Skeleton className="h-14 w-40" />
            <Skeleton className="ml-auto h-9 w-36" />
          </div>
          <Skeleton className="h-12 w-full" />
        </CardContent>
      </Card>
      <Skeleton className="h-9 w-80" />
      <Card className="py-0">
        <div className="space-y-3 p-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-8 w-full" />
          ))}
        </div>
      </Card>
    </div>
  );
}
