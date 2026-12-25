"use server";

/**
 * The customer's "Tell our team" button on a shipment whose waybill never came.
 *
 * There is no ticketing system, so a request is a CRITICAL notification in the
 * Arena inbox, pointing at the ops booking page. One per shipment: the dedupe
 * key makes a second press a no-op, and the page shows "our team has been told"
 * from the same key, so nobody presses it ten times wondering if it worked.
 */

import * as Sentry from "@sentry/nextjs";
import { auth } from "@clerk/nextjs/server";

import { prisma } from "@/utils/db";
import { emitNotification } from "@/lib/notifications/emit";
import { waybillOutlook } from "@/lib/booking/carrierBookingStall";
import { waybillHelpDedupeKey } from "@/lib/booking/waybillHelp";

export type WaybillHelpResult =
  | { success: true; alreadyReported: boolean }
  | { success: false; message: string };

export async function requestWaybillHelpAction(
  shipmentId: string,
): Promise<WaybillHelpResult> {
  try {
    const { orgId: clerkOrgId, userId } = await auth();
    if (!clerkOrgId || !userId) {
      return { success: false, message: "Please sign in again." };
    }

    const shipment = await prisma.shipment.findFirst({
      where: { id: shipmentId, org: { clerkOrgId } },
      select: {
        id: true,
        shipmentNumber: true,
        mode: true,
        createdAt: true,
        bookedAt: true,
        updatedAt: true,
        domesticCourierStatus: true,
        domesticLabelDocumentId: true,
        intlBookingStatus: true,
        intlLabelDocumentId: true,
        org: { select: { name: true, companyName: true } },
      },
    });
    if (!shipment) {
      return { success: false, message: "Shipment not found." };
    }

    const isDomestic = shipment.mode === "DOMESTIC";
    const outlook = waybillOutlook({
      status: isDomestic ? shipment.domesticCourierStatus : shipment.intlBookingStatus,
      hasLabel: Boolean(
        isDomestic ? shipment.domesticLabelDocumentId : shipment.intlLabelDocumentId,
      ),
      since: shipment.bookedAt ?? shipment.createdAt,
      lastActivity: shipment.updatedAt,
    });
    // Only for the case the page offers it in. Anything else has nothing for
    // ops to fix yet, or is already fixed.
    if (outlook !== "delayed") {
      return {
        success: false,
        message: "This shipment's label is not delayed. Refresh the page to see its latest state.",
      };
    }

    const dedupeKey = waybillHelpDedupeKey(shipment.id);
    const existing = await prisma.notification.findFirst({
      where: { dedupeKey },
      select: { id: true },
    });
    if (existing) return { success: true, alreadyReported: true };

    const orgName = shipment.org.companyName?.trim() || shipment.org.name;
    const created = await emitNotification({
      kind: "COURIER_BOOKING_FAILED",
      severity: "CRITICAL",
      title: `${shipment.shipmentNumber}: customer is asking about their waybill`,
      body: `${orgName} pressed "Tell our team" on a paid booking with no label. Book it or contact them.`,
      linkHref: isDomestic
        ? `/arena-dashboard/domestic-bookings/${shipment.id}`
        : `/arena-dashboard/bookings/${shipment.id}`,
      shipmentId: shipment.id,
      createdBy: userId,
      dedupeKey,
    });

    // emitNotification never throws; false here is a write that failed (or a
    // double press racing this one, which the next page load shows as sent).
    if (!created) {
      return {
        success: false,
        message: "Could not reach our team just now. Please email us instead.",
      };
    }
    return { success: true, alreadyReported: false };
  } catch (err) {
    Sentry.captureException(err, {
      tags: { location: "requestWaybillHelpAction" },
      extra: { shipmentId },
    });
    return {
      success: false,
      message: "Could not reach our team just now. Please email us instead.",
    };
  }
}
