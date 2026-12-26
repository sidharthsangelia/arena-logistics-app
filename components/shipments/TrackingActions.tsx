"use client";

import Link from "next/link";
import { Link2, MapPin } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Under the tracking number on the shipment page: open the tracker on this
 * shipment, and copy the receiver's link (lib/tracking/shareLink.ts). The copy
 * button is left out when there is no link: share links are off, or the
 * shipment has not been paid for yet.
 */
export function TrackingActions({
  shipmentNumber,
  sharePath,
  className,
}: {
  shipmentNumber: string;
  sharePath: string | null;
  className?: string;
}) {
  async function copy() {
    if (!sharePath) return;
    const url = `${window.location.origin}${sharePath}`;
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Tracking link copied", {
        description: "Anyone with the link can see where the parcel is. It shows no prices or addresses.",
      });
    } catch {
      toast.error("Could not copy the link", { description: url });
    }
  }

  return (
    <div className={cn("flex items-center justify-end gap-2", className)}>
      <Button asChild variant="outline" size="sm">
        <Link href={`/track?q=${encodeURIComponent(shipmentNumber)}`}>
          <MapPin className="size-3.5" />
          Track
        </Link>
      </Button>
      {sharePath && (
        <Button variant="outline" size="sm" onClick={copy}>
          <Link2 className="size-3.5" />
          Copy tracking link
        </Button>
      )}
    </div>
  );
}

/** Same buttons, inert, for the loading state. */
export function TrackingActionsSkeleton({ share = true, className }: { share?: boolean; className?: string }) {
  return (
    <div aria-hidden className={cn("pointer-events-none flex items-center justify-end gap-2", className)}>
      <Button variant="outline" size="sm" tabIndex={-1}>
        <MapPin className="size-3.5" />
        Track
      </Button>
      {share && (
        <Button variant="outline" size="sm" tabIndex={-1}>
          <Link2 className="size-3.5" />
          Copy tracking link
        </Button>
      )}
    </div>
  );
}
