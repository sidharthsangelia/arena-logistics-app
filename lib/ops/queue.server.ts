import "server-only";

import { unstable_cache } from "next/cache";

import { prisma } from "@/utils/db";
import type { ShipmentMode } from "@/generated/prisma";
import { SHIPMENTS_LIST_TAG } from "@/queries/shipments";
import { QUEUE_STATUSES, type QueueStatus } from "@/lib/ops/queue";

export interface QueueRow {
  id: string;
  shipmentNumber: string;
  mode: ShipmentMode;
  status: QueueStatus;
  /** When it entered its current status. */
  sinceIso: string;
  orgName: string;
  clientName: string | null;
  pickupCity: string | null;
  deliveryCity: string | null;
}

/** Far above a normal day's queue, so the late ones are always among them. */
const MAX_ROWS = 300;

/**
 * Bookings waiting on Arena. Oldest first from the database; the page sorts by
 * lateness at render, since that changes by the minute and the cache does not.
 * Status changes expire SHIPMENTS_LIST_TAG, so a booking leaves the queue at once.
 */
export const getOpsQueue = unstable_cache(
  async (): Promise<{ rows: QueueRow[]; total: number }> => {
    const where = { status: { in: QUEUE_STATUSES } };
    const [shipments, total] = await Promise.all([
      prisma.shipment.findMany({
        where,
        orderBy: { createdAt: "asc" },
        take: MAX_ROWS,
        select: {
          id: true,
          shipmentNumber: true,
          mode: true,
          status: true,
          createdAt: true,
          bookedAt: true,
          org: { select: { name: true, companyName: true } },
          client: { select: { companyName: true } },
          pickupAddress: { select: { city: true } },
          deliveryAddress: { select: { city: true } },
          statusHistory: {
            orderBy: { createdAt: "desc" },
            take: 5,
            select: { createdAt: true, fromStatus: true, toStatus: true },
          },
        },
      }),
      prisma.shipment.count({ where }),
    ]);

    return {
      total,
      rows: shipments.map((s) => {
        // Notes are logged as events that go from a status to itself, and they
        // must not restart the clock.
        const entered = s.statusHistory.find((e) => e.toStatus === s.status && e.fromStatus !== s.status);
        return {
          id: s.id,
          shipmentNumber: s.shipmentNumber,
          mode: s.mode,
          status: s.status as QueueStatus,
          sinceIso: (entered?.createdAt ?? s.bookedAt ?? s.createdAt).toISOString(),
          orgName: s.org.companyName || s.org.name,
          clientName: s.client?.companyName ?? null,
          pickupCity: s.pickupAddress.city,
          deliveryCity: s.deliveryAddress.city,
        };
      }),
    };
  },
  ["ops-queue"],
  { revalidate: 30, tags: [SHIPMENTS_LIST_TAG] },
);
