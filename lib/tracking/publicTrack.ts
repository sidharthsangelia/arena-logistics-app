import "server-only";

import * as Sentry from "@sentry/nextjs";

import { prisma } from "@/utils/db";
import { trackByQuery } from "@/lib/services/shipmentTracking.service";
import type { CanonicalTrackResult, TrackingEvent } from "@/lib/tracking-adapters/core/tracking.types";
import { STATUS_CONFIG } from "@/utils/statusConfigColors";

import { verifyShareCode } from "./shareLink";

/**
 * lib/tracking/publicTrack.ts
 *
 * What the receiver's link (/t/...) shows. The person opening it has no
 * account, so it goes through the customer's own path (org scope, so vendor
 * names are already swapped for carrier brands) and then drops anything that
 * is the sender's business rather than the parcel's whereabouts:
 *
 *   kept     status, journey, carrier scans with place and time, route as
 *            cities, ship date, weight, pieces, carrier waybills
 *   dropped  prices, names, addresses, phone numbers (never in the result),
 *            the sourcing vendor, the service name, and the text of Arena's
 *            own status notes, which are written for the customer and ops
 *
 * Every view asks the carriers, so answers are held for a few minutes per
 * instance: a link pasted into a busy chat should not hammer a vendor API.
 */

const CACHE_MS = 5 * 60_000;
const cache = new Map<string, { at: number; value: PublicTracking | null }>();

export interface PublicTracking {
  shipmentNumber: string;
  delivered: boolean;
  cancelled: boolean;
  result: CanonicalTrackResult;
}

/** Statuses that never reached a carrier; a link to them shows nothing. */
const NOT_SHAREABLE = new Set(["DRAFT", "PENDING_PAYMENT"]);

/** Our own timeline's headlines a receiver can read. Payment steps are not theirs. */
const PUBLIC_INTERNAL_LABELS = new Set(
  (["BOOKED", "PROCESSING", "IN_TRANSIT", "OUT_FOR_DELIVERY", "DELIVERED", "CUSTOMS_HOLD", "ON_HOLD", "CANCELLED", "DOCUMENTS_PENDING"] as const).map(
    (s) => STATUS_CONFIG[s].label,
  ),
);

function publicEvents(events: readonly TrackingEvent[]): TrackingEvent[] {
  return events
    .filter((e) => e.leg !== "internal" || PUBLIC_INTERNAL_LABELS.has(e.status))
    .map((e) => (e.leg === "internal" ? { ...e, description: "" } : e));
}

export async function getPublicTracking(code: string): Promise<PublicTracking | null> {
  const shipmentNumber = verifyShareCode(code);
  if (!shipmentNumber) return null;

  const hit = cache.get(shipmentNumber);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;

  const value = await load(shipmentNumber).catch((err) => {
    Sentry.captureException(err, { tags: { location: "getPublicTracking" }, extra: { shipmentNumber } });
    return null;
  });
  cache.set(shipmentNumber, { at: Date.now(), value });
  return value;
}

async function load(shipmentNumber: string): Promise<PublicTracking | null> {
  const shipment = await prisma.shipment.findUnique({
    where: { shipmentNumber },
    select: { orgId: true, status: true },
  });
  if (!shipment || NOT_SHAREABLE.has(shipment.status)) return null;

  const response = await trackByQuery({
    query: shipmentNumber,
    scope: { kind: "org", orgId: shipment.orgId },
  });
  if (!response.result) return null;

  const r = response.result;
  const events = publicEvents(r.events);
  const result: CanonicalTrackResult = {
    ...r,
    vendorId: "",
    vendorName: "",
    shipmentInfo: { ...r.shipmentInfo, service: undefined },
    events,
    latestEvent: events[0] ?? null,
    legs: (r.legs ?? []).map((l) => ({ ...l, error: undefined })),
  };

  return {
    shipmentNumber,
    delivered: shipment.status === "DELIVERED",
    cancelled: shipment.status === "CANCELLED",
    result,
  };
}
