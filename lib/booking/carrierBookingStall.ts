/**
 * When a carrier booking that has not finished counts as stuck.
 *
 * Shared by the 15-minute check that flags such bookings for ops
 * (lib/inngest/functions/flagStalledCarrierBookings.ts) and the customer's
 * shipment page, which stops promising a label "within a minute" at the same
 * point. The page reads the clock itself rather than waiting for the check,
 * because the check runs on the same queue whose failure it exists to catch.
 */

/** Far past the booking job's own retry schedule. */
export const CARRIER_BOOKING_STALL_MINUTES = 60;

export type CarrierBookingState =
  | "NOT_REQUIRED"
  | "PENDING"
  | "BOOKED"
  | "FAILED"
  | "CANCELLED";

/**
 * What the customer should be told about their waybill.
 *
 * - `ready`: a label is filed.
 * - `waiting`: booking in progress, still inside the normal window.
 * - `delayed`: no label, and either the booking failed or it has gone quiet for
 *   longer than CARRIER_BOOKING_STALL_MINUTES. Either way a person has to act.
 * - `none`: nothing was booked through an API, so nothing is promised.
 */
export function waybillOutlook(input: {
  status: CarrierBookingState;
  hasLabel: boolean;
  /** When the booking was paid (bookedAt), or created if that is missing. */
  since: Date;
  /** Last time the row was written; each booking attempt touches it. */
  lastActivity: Date;
  now?: Date;
}): "ready" | "waiting" | "delayed" | "none" {
  if (input.status === "NOT_REQUIRED" || input.status === "CANCELLED") {
    return input.hasLabel ? "ready" : "none";
  }
  if (input.hasLabel) return "ready";
  if (input.status === "FAILED") return "delayed";

  const now = (input.now ?? new Date()).getTime();
  const quietFor = now - Math.max(input.since.getTime(), input.lastActivity.getTime());
  return quietFor > CARRIER_BOOKING_STALL_MINUTES * 60_000 ? "delayed" : "waiting";
}
