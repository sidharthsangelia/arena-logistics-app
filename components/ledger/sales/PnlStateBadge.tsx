import { Badge } from "@/components/ui/badge";
import { PNL_STATE_LABELS, type PnlState } from "@/lib/ledger/config";
import { cn } from "@/lib/utils";

/** Four tones only: neutral, attention, bad, muted (repo status palette). */
export function PnlStateBadge({ state, isLoss }: { state: PnlState; isLoss: boolean }) {
  return (
    <span className="inline-flex flex-wrap gap-1">
      <Badge
        variant="outline"
        className={cn(
          "font-normal",
          state === "DISPUTE" && "border-amber-300 text-amber-800 dark:text-amber-300",
          (state === "CANCELLED" || state === "NO_COST") && "text-muted-foreground",
        )}
      >
        {PNL_STATE_LABELS[state]}
      </Badge>
      {isLoss ? (
        <Badge variant="outline" className="border-red-300 font-normal text-red-700 dark:text-red-400">
          Loss
        </Badge>
      ) : null}
    </span>
  );
}
