"use client";

import { useState, useTransition } from "react";
import { CircleAlert, Mail, Send } from "lucide-react";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { requestWaybillHelpAction } from "@/actions/shipments/waybillHelp.action";
import { SUPPORT_EMAIL } from "@/lib/help/types";

/**
 * Shown on a paid shipment whose label never came: the booking failed, or it
 * has been silent past the stall window (lib/booking/carrierBookingStall.ts).
 * Replaces the "usually ready within a minute" line, which by then is untrue.
 *
 * Never names the courier vendor or the cause. The customer needs to know their
 * money is safe and how to reach a person; ops get the reason on their page.
 */
export function WaybillDelayedNotice({
  shipmentId,
  shipmentNumber,
  alreadyReported,
}: {
  shipmentId: string;
  shipmentNumber: string;
  alreadyReported: boolean;
}) {
  const [reported, setReported] = useState(alreadyReported);
  const [pending, startTransition] = useTransition();

  const mailto = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(
    `Shipping label for ${shipmentNumber}`,
  )}`;

  const tellTeam = () =>
    startTransition(async () => {
      const result = await requestWaybillHelpAction(shipmentId);
      if (result.success) {
        setReported(true);
        toast.success("Our team has been told", {
          description: "We will email you as soon as the label is ready.",
        });
      } else {
        toast.error(result.message);
      }
    });

  return (
    <Alert className="mt-2">
      <CircleAlert />
      <AlertTitle>Your shipping label is taking longer than usual</AlertTitle>
      <AlertDescription>
        <p>
          Your booking and payment are safe. We could not finish booking your
          shipment with the carrier automatically, so a person on our team is
          needed to complete it. Nothing is cancelled and you do not need to
          book again.
        </p>
        <p>
          {reported
            ? "Our team has been told and is on it. We will email you as soon as the label is ready. If it is urgent, write to us."
            : "Let our team know and we will sort it out, or write to us directly."}
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          {!reported && (
            <Button size="sm" onClick={tellTeam} disabled={pending}>
              <Send />
              {pending ? "Sending" : "Tell our team"}
            </Button>
          )}
          <Button size="sm" variant="outline" asChild>
            <a href={mailto}>
              <Mail />
              Email {SUPPORT_EMAIL}
            </a>
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}
