"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Truck,
  Home,
  Warehouse,
  ArrowRight,
  Loader2,
  CheckCircle2,
  PackageCheck,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { bookFirstMilePickup } from "@/actions/book/firstMilePickupBooking.action";

interface Props {
  shipmentId: string;
  courierName: string | null;
  charge: number | null;
  currency: string;
  pickupFromLabel: string;
  pickupContact: string | null;
  hubLabel: string | null;
  weightKg: number;
  boxes: number;
  booked: {
    awb: string | null;
    orderId: string | null;
    bookedAt: string | null; // pre-formatted
  };
}

function money(n: number | null, currency: string): string {
  if (n == null) return "Not set";
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(n);
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-medium text-foreground">{value}</span>
    </div>
  );
}

export function FirstMilePickupBooking(props: Props) {
  const { shipmentId, booked } = props;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [isPending, startTransition] = useTransition();
  /**
   * Authorise a courier the vendor picks when the paid-for one can no longer be
   * identified.
   *
   * This used to be a two-stage prompt: book, get COURIER_UNRESOLVED back, then
   * confirm. It cannot work that way now — the booking runs as a durable job, so
   * the action returns before the courier has been resolved at all. An up-front
   * opt-in is the honest replacement, and it matches how the domestic courier
   * panel has always asked the same question.
   */
  const [allowAutoAssign, setAllowAutoAssign] = useState(false);

  const alreadyBooked = Boolean(booked.awb);

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (!next) setAllowAutoAssign(false); // never carries across dialogs
  }

  function handleBook() {
    startTransition(async () => {
      const result = await bookFirstMilePickup(
        shipmentId,
        allowAutoAssign ? { allowAutoAssign: true } : undefined,
      );
      if (result.success) {
        setOpen(false);
        setAllowAutoAssign(false);
        toast.success("Pickup queued with Shipmozo", {
          description:
            "The AWB appears here once the courier issues it, usually within a minute.",
        });
        router.refresh();
      } else {
        toast.error("Couldn't queue the pickup", { description: result.message });
      }
    });
  }

  // --- Already booked: compact confirmation --------------------------------
  if (alreadyBooked) {
    return (
      <div className="space-y-2.5">
        <p className="flex items-center gap-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
          <PackageCheck className="h-3.5 w-3.5 shrink-0" />
          Pickup booked with Shipmozo
        </p>
        <Row label="AWB" value={<span className="font-mono">{booked.awb}</span>} />
        {props.courierName && <Row label="Courier" value={props.courierName} />}
        {booked.orderId && (
          <Row
            label="Shipmozo order"
            value={<span className="font-mono text-xs">{booked.orderId}</span>}
          />
        )}
        {booked.bookedAt && <Row label="Booked" value={booked.bookedAt} />}
        <p className="pt-1 text-[10px] v2:text-xs leading-relaxed text-muted-foreground/70">
          Status updates arrive automatically from Shipmozo and advance the
          pickup leg below.
        </p>
      </div>
    );
  }

  // --- Not booked: review + confirm ----------------------------------------
  return (
    <div className="space-y-3">
        <p className="text-xs leading-relaxed text-muted-foreground">
          Push this pickup to Shipmozo so the courier collects from the customer
          and brings it to the hub. No need to open the Shipmozo panel.
        </p>

        <Dialog open={open} onOpenChange={onOpenChange}>
          <DialogTrigger asChild>
            <Button size="sm" className="h-8 w-full text-xs">
              <Truck className="mr-1.5 h-3 w-3" />
              Book pickup with Shipmozo
            </Button>
          </DialogTrigger>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Confirm door pickup</DialogTitle>
              <DialogDescription>
                Review the pickup before it is queued. The job books the exact
                courier the customer paid for, pushes the order and schedules
                collection; the AWB lands here within a minute.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-3 py-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border bg-muted/30 px-3 py-2.5 text-sm">
                <span className="flex items-center gap-1.5 font-medium">
                  <Home className="h-3.5 w-3.5 text-muted-foreground" />
                  {props.pickupFromLabel || "Pickup"}
                </span>
                <ArrowRight className="h-3.5 w-3.5 text-muted-foreground/60" />
                <span className="flex items-center gap-1.5 font-medium">
                  <Warehouse className="h-3.5 w-3.5 text-muted-foreground" />
                  {props.hubLabel ? `${props.hubLabel} hub` : "Carrier hub"}
                </span>
              </div>

              <div className="space-y-2">
                <Row label="Courier" value={props.courierName ?? "As booked"} />
                {props.pickupContact && (
                  <Row label="Pickup contact" value={props.pickupContact} />
                )}
                <Row
                  label="Parcel"
                  value={`${props.boxes} box${props.boxes !== 1 ? "es" : ""} · ${props.weightKg.toFixed(2)} kg`}
                />
                <Row label="Pickup charge" value={money(props.charge, props.currency)} />
              </div>

              <div className="flex items-start gap-2 border-t pt-3">
                <Checkbox
                  id="first-mile-auto-assign"
                  checked={allowAutoAssign}
                  onCheckedChange={(v) => setAllowAutoAssign(v === true)}
                  disabled={isPending}
                />
                <Label
                  htmlFor="first-mile-auto-assign"
                  className="text-xs leading-relaxed font-normal text-muted-foreground"
                >
                  Let Shipmozo pick the courier if the paid-for service can no
                  longer be found. Without this, a pickup whose courier cannot be
                  confirmed stops and waits for a person rather than travelling
                  on a service nobody chose.
                </Label>
              </div>
            </div>

            <DialogFooter>
              <Button
                variant="outline"
                size="sm"
                onClick={() => onOpenChange(false)}
                disabled={isPending}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                variant={allowAutoAssign ? "destructive" : "default"}
                onClick={handleBook}
                disabled={isPending}
              >
                {isPending ? (
                  <>
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    Queueing...
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />
                    {allowAutoAssign
                      ? "Book, auto-assign allowed"
                      : "Confirm & book"}
                  </>
                )}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
    </div>
  );
}
