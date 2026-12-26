"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { startBookingFromSeed } from "@/actions/book/bookingSeed.action";
import type { BookingSeedInput } from "@/lib/booking/seed";

/**
 * Starts a booking from a rate card, a past shipment or an address
 * (docs/uiUxReview.md 7.11) and opens /book on it.
 *
 * The server saves the seed as the user's booking draft. When an unfinished
 * booking is already there, nothing is replaced until the customer says so:
 * `dialog` asks, and must be rendered by the caller.
 *
 *   const { start, pendingKey, dialog } = useStartBooking();
 *   <Button onClick={() => start(seed, key)} disabled={pendingKey === key}>Book</Button>
 *   {dialog}
 */
export function useStartBooking() {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{
    seed: BookingSeedInput;
    key: string;
    label: string | null;
  } | null>(null);

  const run = (seed: BookingSeedInput, key: string, replace: boolean) => {
    setPendingKey(key);
    startTransition(async () => {
      const result = await startBookingFromSeed(seed, { replace });
      if (!result.ok) {
        toast.error(result.error);
        setPendingKey(null);
        return;
      }
      if (!result.data.started) {
        setConflict({ seed, key, label: result.data.conflict.label });
        setPendingKey(null);
        return;
      }
      // Stays "pending" through the navigation, so the button does not flick
      // back to idle before the booking form appears.
      toast.success("Booking started", { description: "We filled in what we already know." });
      router.push("/book");
    });
  };

  const dialog = (
    <AlertDialog open={!!conflict} onOpenChange={(open) => !open && setConflict(null)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Replace your unfinished booking?</AlertDialogTitle>
          <AlertDialogDescription>
            {conflict?.label
              ? `You have a booking to ${conflict.label} that you have not finished. `
              : "You have a booking you have not finished. "}
            Starting this one replaces it. Your documents in the vault are not affected.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => router.push("/book")}>
            Open the unfinished one
          </AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              if (conflict) run(conflict.seed, conflict.key, true);
              setConflict(null);
            }}
          >
            Replace it
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  return {
    start: (seed: BookingSeedInput, key = "default") => run(seed, key, false),
    /** The key of the button whose booking is starting, or null. */
    pendingKey: isPending || pendingKey ? pendingKey : null,
    dialog,
  };
}
