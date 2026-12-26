/**
 * lib/inngest/functions/flagStalledCarrierBookings.ts
 *
 * Catches paid bookings whose carrier booking never finished and never failed.
 *
 * The booking jobs mark a row FAILED in their onFailure handler once every
 * retry is spent. That handler never runs when the job itself never ran or
 * never finished: the event was not sent (createShipment swallows a send
 * failure), the run was cancelled, the app was not synced to Inngest, or the
 * failure handler's own write failed. Those rows sat at PENDING for good, and
 * the customer's page kept promising a label "within a minute".
 *
 * Every 15 minutes this moves such rows to FAILED, with a reason, and raises
 * the same CRITICAL notification a failed job would. A run that later finishes
 * still wins: the assign step writes BOOKED over FAILED.
 *
 * "Stalled" is read from updatedAt, which every booking attempt touches
 * (prepare-booking and the create-order marker both write the row). An hour of
 * silence is far past the job's retry schedule.
 */

import * as Sentry from "@sentry/nextjs";

import {
  DomesticCourierStatus,
  IntlBookingStatus,
  ShipmentMode,
  ShipmentStatus,
} from "@/generated/prisma";
import { prisma } from "@/utils/db";
import { CARRIER_BOOKING_STALL_MINUTES } from "@/lib/booking/carrierBookingStall";
import {
  notifyCourierBookingFailed,
  notifyCustomerLabelDelayed,
  notifyIntlBookingFailed,
} from "@/lib/notifications/emit";

import { inngest } from "../client";

/**
 * Paid and not yet moved. A shipment ops have already advanced past these was
 * handled outside the automatic path (booked by phone, AWB kept elsewhere), and
 * flagging it now would only tell its customer something went wrong.
 */
const AWAITING_WAYBILL_STATUSES = [
  ShipmentStatus.BOOKED,
  ShipmentStatus.PROCESSING,
  ShipmentStatus.DOCUMENTS_PENDING,
];

const STALL_REASON =
  "No result from the booking job for over an hour. It may never have started (queue unreachable or app not synced to Inngest) or it stopped without reporting. Check the vendor panel for this shipment before pressing Retry.";

export const flagStalledCarrierBookings = inngest.createFunction(
  {
    id: "flag-stalled-carrier-bookings",
    name: "Booking: flag carrier bookings that never finished",
    triggers: [{ cron: "TZ=Asia/Kolkata */15 * * * *" }],
    concurrency: [{ limit: 1 }],
    retries: 1,
  },

  async ({ step }) => {
    const flagged = await step.run("flag-stalled", async () => {
      const cutoff = new Date(
        Date.now() - CARRIER_BOOKING_STALL_MINUTES * 60_000,
      );

      const [domestic, intl] = await Promise.all([
        prisma.shipment.findMany({
          where: {
            mode: ShipmentMode.DOMESTIC,
            domesticCourierStatus: DomesticCourierStatus.PENDING,
            status: { in: AWAITING_WAYBILL_STATUSES },
            updatedAt: { lt: cutoff },
          },
          select: {
            id: true,
            shipmentNumber: true,
            org: { select: { name: true } },
          },
          take: 100,
        }),
        prisma.shipment.findMany({
          where: {
            mode: { not: ShipmentMode.DOMESTIC },
            intlBookingStatus: IntlBookingStatus.PENDING,
            status: { in: AWAITING_WAYBILL_STATUSES },
            updatedAt: { lt: cutoff },
          },
          select: {
            id: true,
            shipmentNumber: true,
            org: { select: { name: true } },
          },
          take: 100,
        }),
      ]);

      const out: string[] = [];

      for (const row of domestic) {
        try {
          // Conditional on still being PENDING and still stale, so a run that
          // finished between the read and here is never overwritten.
          const { count } = await prisma.shipment.updateMany({
            where: {
              id: row.id,
              domesticCourierStatus: DomesticCourierStatus.PENDING,
              updatedAt: { lt: cutoff },
            },
            data: {
              domesticCourierStatus: DomesticCourierStatus.FAILED,
              domesticCourierError: STALL_REASON,
            },
          });
          if (count === 0) continue;
          await notifyCourierBookingFailed({
            shipmentId: row.id,
            shipmentNumber: row.shipmentNumber,
            orgName: row.org.name,
            reason: STALL_REASON,
          });
          await notifyCustomerLabelDelayed(row.id);
          out.push(row.shipmentNumber);
        } catch (err) {
          Sentry.captureException(err, {
            tags: { location: "flagStalledCarrierBookings", shipmentId: row.id },
          });
        }
      }

      for (const row of intl) {
        try {
          const { count } = await prisma.shipment.updateMany({
            where: {
              id: row.id,
              intlBookingStatus: IntlBookingStatus.PENDING,
              updatedAt: { lt: cutoff },
            },
            data: {
              intlBookingStatus: IntlBookingStatus.FAILED,
              intlBookingError: STALL_REASON,
            },
          });
          if (count === 0) continue;
          await notifyIntlBookingFailed({
            shipmentId: row.id,
            shipmentNumber: row.shipmentNumber,
            orgName: row.org.name,
            reason: STALL_REASON,
          });
          await notifyCustomerLabelDelayed(row.id);
          out.push(row.shipmentNumber);
        } catch (err) {
          Sentry.captureException(err, {
            tags: { location: "flagStalledCarrierBookings", shipmentId: row.id },
          });
        }
      }

      return out;
    });

    return { flagged };
  },
);
