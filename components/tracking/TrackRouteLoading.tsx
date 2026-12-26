import { ArrowRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

import { cn } from "@/lib/utils";

import { TrackEmptyStateV2 } from "./TrackResultV2";
import { TRACK_BUTTON_V2, TRACK_INPUT_V2, TRACK_PAGE, TrackEmptyState, TrackHeader } from "./trackParts";

/**
 * Route-level fallback for /track and /arena-dashboard/track. Tracking reads
 * nothing until a number is submitted, so this only covers the view's chunk
 * arriving, and the page it stands in for is the empty state.
 *
 * Header and empty state are the real components (trackParts.tsx), so the copy
 * cannot drift. Only the search input, where the form mounts, is a skeleton.
 * The Track button renders as the real page first shows it: disabled, because
 * the box is empty.
 */
export function TrackRouteLoading() {
  return (
    <div className={TRACK_PAGE} aria-busy="true">
      <TrackHeader />

      <div className="flex gap-2 mb-6">
        <Skeleton className={cn("h-8 flex-1 rounded-lg", TRACK_INPUT_V2)} />
        <Button disabled tabIndex={-1} aria-hidden className={cn("shrink-0", TRACK_BUTTON_V2)}>
          Track
          <ArrowRight className="ml-1.5 h-4 w-4" />
        </Button>
      </div>

      <div className="v2:hidden"><TrackEmptyState /></div>
      <div className="hidden v2:block"><TrackEmptyStateV2 /></div>
    </div>
  );
}
