"use client";

import { Loader2, RotateCcw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useStartBooking } from "@/components/booking/useStartBooking";

/**
 * Book again (docs/uiUxReview.md 7.11): a new booking with this shipment's
 * addresses, boxes and contents filled in. Rates are quoted fresh; nothing
 * about the old price carries over.
 */
export function BookAgainButton({
  shipmentId,
  className,
}: {
  shipmentId: string;
  className?: string;
}) {
  const { start, pendingKey, dialog } = useStartBooking();
  const pending = pendingKey === shipmentId;

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className={className}
        disabled={pending}
        onClick={() => start({ kind: "rebook", shipmentId }, shipmentId)}
      >
        {pending ? <Loader2 className="size-3.5 animate-spin" /> : <RotateCcw className="size-3.5" />}
        Book again
      </Button>
      {dialog}
    </>
  );
}

/** The same button, inert, for the route's loading screen (no id there yet). */
export function BookAgainButtonPlaceholder() {
  return (
    <Button type="button" variant="outline" size="sm" disabled aria-hidden tabIndex={-1}>
      <RotateCcw className="size-3.5" />
      Book again
    </Button>
  );
}
