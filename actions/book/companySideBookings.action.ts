"use server";

import { auth } from "@clerk/nextjs/server";
import { after } from "next/server";
import { prisma } from "@/utils/db";
import { revalidatePath, updateTag } from "next/cache";
import { ShipmentStatus } from "@/generated/prisma";
import { SHIPMENTS_LIST_TAG, SHIPMENTS_COUNTS_TAG } from "@/queries/shipments";
import {
  sendShipmentMilestoneEmail,
  type ShipmentEmailResult,
} from "@/lib/email/shipment/send";
import { notifyShipmentStatusChanged } from "@/lib/notifications/emit";
import { syncShipmentRewards } from "@/lib/rewards/ledger";
import { inngest, shipmentCancelled } from "@/lib/inngest/client";
import { creditNotesEnabled } from "@/lib/invoices/tax/config";
import {
  type UpdateFirstMileInput,
  type UpdateFirstMileResult,
} from "@/lib/booking/firstMileStatus";
import { applyFirstMileTransition } from "@/lib/booking/firstMileTransition";
import * as Sentry from "@sentry/nextjs";

const ARENA_ORG_ID = process.env.ARENA_ORG_ID!;

// ---------------------------------------------------------------------------
// Auth guard — must be Arena staff
// ---------------------------------------------------------------------------

async function assertArenaStaff(): Promise<{ userId: string }> {
  const { userId, orgId } = await auth();
  if (!userId || orgId !== ARENA_ORG_ID) {
    throw new Error("Unauthorised");
  }
  return { userId };
}

// ---------------------------------------------------------------------------
// Update shipment status
// ---------------------------------------------------------------------------

export type UpdateStatusResult =
  | {
      success: true;
      emailed: boolean;
      /**
       * Who the email actually reached. "associate" means a business associate
       * received it instead of their client, which is a setting they chose and
       * not a failure, so the toast must not report it as either a success for
       * the client or a problem to fix.
       */
      emailAudience: ShipmentEmailResult["audience"];
    }
  | { success: false; message: string };

export async function updateShipmentStatus(
  shipmentId: string,
  newStatus: ShipmentStatus,
  note?: string
): Promise<UpdateStatusResult> {
  try {
    const { userId } = await assertArenaStaff();

    const current = await prisma.shipment.findUnique({
      where: { id: shipmentId },
      select: { status: true, orgId: true },
    });

    if (!current) return { success: false, message: "Shipment not found." };

    await prisma.$transaction([
      prisma.shipment.update({
        where: { id: shipmentId },
        data: {
          status: newStatus,
          ...(newStatus === ShipmentStatus.BOOKED ? { bookedAt: new Date() } : {}),
        },
      }),
      prisma.shipmentStatusEvent.create({
        data: {
          shipmentId,
          fromStatus: current.status,
          toStatus: newStatus,
          note: note?.trim() || null,
          changedByType: "OPS",
          changedById: userId,
        },
      }),
    ]);

    revalidatePath(`/arena-dashboard/bookings/${shipmentId}`);
    revalidatePath("/arena-dashboard/bookings");
    // The status just changed, which is exactly what the tenant-facing
    // /shipments list and its stat cards show — updateTag expires it
    // immediately (read-your-own-writes) rather than waiting out the TTL.
    updateTag(SHIPMENTS_LIST_TAG);
    updateTag(SHIPMENTS_COUNTS_TAG);

    // Notify the sender when the shipment reaches a customer milestone. Only
    // fires on a real transition (skips re-saving the same status) and is
    // strictly non-blocking — sendShipmentMilestoneEmail never throws, so a
    // send failure can never fail the status update the ops user just made.
    // `emailed` reflects whether Resend actually accepted the message, so the
    // UI toast can be honest about whether the client was notified.
    let emailed = false;
    let emailAudience: ShipmentEmailResult["audience"] = "none";
    if (newStatus !== current.status) {
      ({ sent: emailed, audience: emailAudience } =
        await sendShipmentMilestoneEmail(shipmentId, newStatus));
    }

    // Tell the tenant's own inbox about the move. Scheduled with `after` so the
    // notification write happens once the ops user already has their response
    // back; it is a record for somebody else, and nobody should wait on it.
    if (newStatus !== current.status) {
      after(() => notifyShipmentStatusChanged(shipmentId, newStatus));
      // Unlock points on delivery, void them on cancellation. Never throws.
      after(() => syncShipmentRewards(shipmentId));
      // A credit note follows a day later if it is still cancelled then.
      if (newStatus === ShipmentStatus.CANCELLED && creditNotesEnabled()) {
        after(() =>
          inngest
            .send(shipmentCancelled.create({ shipmentId, orgId: current.orgId }))
            .then(() => undefined)
            .catch((error) => Sentry.captureException(error, { tags: { location: "updateShipmentStatus.creditNote" } })),
        );
      }
    }

    return { success: true, emailed, emailAudience };
  } catch (err) {
    console.error("[updateShipmentStatus]", err);
    return { success: false, message: "Failed to update status. Please try again." };
  }
}

// ---------------------------------------------------------------------------
// Update the first-mile (door → hub) leg
//
// Ops drive this small linear leg by hand (there is no domestic-courier tracking
// adapter yet). Advancing to PICKED_UP / ARRIVED_AT_HUB stamps the matching
// timestamp once, logs a note on the main timeline for the audit trail, and — on
// the two milestones that matter — emails the customer and posts to their inbox.
// ARRIVED_AT_HUB is also the moment pay-on-arrival bookings become collectable.
// ---------------------------------------------------------------------------

export async function updateFirstMileStatus(
  input: UpdateFirstMileInput,
): Promise<UpdateFirstMileResult> {
  try {
    const { userId } = await assertArenaStaff();

    // All the side effects (timestamps, timeline note, customer email + inbox,
    // revalidation) live in the shared transition so the webhook behaves
    // identically. Ops may correct the stage in either direction, so this path
    // does not set onlyForward.
    const result = await applyFirstMileTransition(input.shipmentId, input.status, {
      changedByType: "OPS",
      changedById: userId,
      trackingNumber: input.trackingNumber ?? null,
      trackingUrl: input.trackingUrl ?? null,
      pickupScheduledAt: parseDateInput(input.pickupScheduledAt),
      noteSuffix: input.trackingNumber?.trim()
        ? `tracking ${input.trackingNumber.trim()}`
        : undefined,
    });

    if (!result.success) return result;
    return { success: true, emailed: result.emailed };
  } catch (err) {
    Sentry.captureException(err, {
      tags: { location: "updateFirstMileStatus" },
      extra: { shipmentId: input.shipmentId, status: input.status },
    });
    return {
      success: false,
      message: "Failed to update the pickup leg. Please try again.",
    };
  }
}

/** yyyy-mm-dd (or any parseable date) → Date at local midnight, else null. */
function parseDateInput(value: string | null | undefined): Date | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  const d = new Date(trimmed);
  return Number.isNaN(d.getTime()) ? null : d;
}

// ---------------------------------------------------------------------------
// Update internal notes
// ---------------------------------------------------------------------------

export type UpdateNotesResult =
  | { success: true }
  | { success: false; message: string };

export async function updateInternalNotes(
  shipmentId: string,
  notes: string
): Promise<UpdateNotesResult> {
  try {
    await assertArenaStaff();

    await prisma.shipment.update({
      where: { id: shipmentId },
      data: { internalNotes: notes.trim() || null },
    });

    revalidatePath(`/arena-dashboard/bookings/${shipmentId}`);
    return { success: true };
  } catch (err) {
    console.error("[updateInternalNotes]", err);
    return { success: false, message: "Failed to save notes. Please try again." };
  }
}