/**
 * lib/delipack/trackShape.ts
 * -----------------------------------------------------------------------------
 * Delhivery B2B tracking, as returned through Delipack, read into our tracking
 * vocabulary. Pure; tested in utils/delipack.test.ts.
 *
 * Two sources, because Delhivery's LTL API splits them:
 *   - GET /lrn/track gives the LR's LATEST status only (their docs: "there will
 *     not be any historical data"), from the fixed list in LR_STATUS below,
 *     plus the LR's waybills.
 *   - GET /api/v1/packages/json?waybill=<master> gives the full scan history,
 *     in Delhivery's own unchanged format (ScanType UD / RT / DL / LT).
 *
 * Problem statuses map to exception / attempted / returned so the 4-hourly
 * sync surfaces them to ops rather than moving the shipment
 * (lib/tracking/carrierStatus.ts).
 */

import type { TrackingEventType } from "@/lib/tracking-adapters/core/tracking.types";
import type { DelhiveryScanDetail } from "./types";

/** Delhivery's LR statuses, from the portal's Shipment Tracking page. */
const LR_STATUS: Record<string, { type: TrackingEventType; label: string }> = {
  MANIFESTED: { type: "booked", label: "Booked" },
  PICKED_UP: { type: "picked_up", label: "Picked up" },
  LEFT_ORIGIN: { type: "in_transit", label: "Left origin city" },
  REACH_DESTINATION: { type: "in_transit", label: "Reached destination city" },
  OFD: { type: "out_for_delivery", label: "Out for delivery" },
  UNDEL_REATTEMPT: { type: "attempted", label: "Delivery attempted" },
  PART_DEL: { type: "exception", label: "Partially delivered" },
  DELIVERED: { type: "delivered", label: "Delivered" },
  RETURNED_INTRANSIT: { type: "returned", label: "Returning to origin" },
  RECEIVED_AT_RETURN_CENTER: { type: "returned", label: "Received at return centre" },
  RETURN_OFD: { type: "returned", label: "Return out for delivery" },
  RETURN_DELIVERED: { type: "returned", label: "Returned to sender" },
  NOT_PICKED: { type: "exception", label: "Not picked up" },
  LOST: { type: "exception", label: "Lost in transit" },
  CANCELLED: { type: "exception", label: "Cancelled" },
};

export function mapLrStatus(status: string | null | undefined): { type: TrackingEventType; label: string } {
  const key = (status ?? "").trim().toUpperCase().replace(/[\s-]+/g, "_");
  return LR_STATUS[key] ?? { type: "unknown", label: (status ?? "").trim() || "Update" };
}

/**
 * One Delhivery scan's event type. ScanType is the family (UD forward, RT
 * return, DL terminal, LT lost); Scan is the status within it.
 */
export function mapDelhiveryScan(
  scanType: string | null | undefined,
  scan: string | null | undefined,
  instructions?: string | null,
): TrackingEventType {
  const type = (scanType ?? "").trim().toUpperCase();
  const s = (scan ?? "").trim().toLowerCase();
  const note = (instructions ?? "").toLowerCase();

  if (type === "LT" || s === "lost") return "exception";
  if (type === "RT" || s === "rto" || s.startsWith("rto")) return "returned";
  if (type === "DL") return s.includes("deliver") ? "delivered" : "returned";
  if (s === "delivered") return "delivered";
  if (s === "manifested") return "booked";
  if (s.includes("not picked")) return "exception";
  if (s === "dispatched" || s.includes("out for delivery")) return "out_for_delivery";
  if (s === "pending") {
    // Pending at the destination is either waiting for dispatch or a failed
    // attempt; Delhivery says which only in the instruction text.
    return /attempt|unavailable|refused|not available|reschedul|closed|incomplete address/.test(note)
      ? "attempted"
      : "in_transit";
  }
  if (s === "in transit") return note.includes("picked") ? "picked_up" : "in_transit";
  return "unknown";
}

/**
 * A Delhivery timestamp as ISO. Their scan times carry no zone and are IST,
 * so a bare "2026-10-04T16:48:19.123" is read as +05:30.
 */
export function delhiveryTimeToIso(value: string | null | undefined): string {
  const raw = (value ?? "").trim();
  if (!raw) return new Date(0).toISOString();
  const hasZone = /([zZ]|[+-]\d{2}:?\d{2})$/.test(raw);
  const d = new Date(hasZone ? raw : `${raw.replace(" ", "T")}+05:30`);
  return Number.isNaN(d.getTime()) ? new Date(0).toISOString() : d.toISOString();
}

export function scanDescription(detail: DelhiveryScanDetail): string {
  return (detail.Instructions ?? "").trim();
}
