/**
 * Types for the payment re-quote (lib/booking/requote.server.ts), kept apart
 * from it so the wizard in the browser can read a refused booking's result.
 */

import type { RateQuote } from "@/lib/types";
import type { ServiceOption } from "@/types/booking.types";

export type RequoteLeg = "service" | "firstMile";

export interface PriceChange {
  leg: RequoteLeg;
  /** What the customer saw. */
  was: number;
  /** The carrier's price now, as a full option to swap in. */
  now: ServiceOption;
}

export type RequoteResult =
  | { ok: true; service: ServiceOption; firstMile: ServiceOption | null }
  | { ok: false; kind: "PRICE_CHANGED"; changes: PriceChange[]; service: ServiceOption; firstMile: ServiceOption | null }
  | { ok: false; kind: "SERVICE_UNAVAILABLE"; leg: RequoteLeg }
  | { ok: false; kind: "QUOTE_FAILED"; leg: RequoteLeg };

/** What createShipmentAction returns when the re-quote refused the booking. */
export type PriceCheckFailure = Exclude<RequoteResult, { ok: true }>;

/** Two prices are the same when they agree to the paisa. */
export function samePrice(a: number, b: number): boolean {
  return Math.abs(Number(a) - Number(b)) < 0.005;
}

/**
 * The quote in a fresh list that is the same service the customer picked.
 *
 * Matched on vendor, product name and courier id. Not on productCode: that is
 * quoteKey(), which has the price inside it, so it changes exactly when we
 * most need to recognise the service. courierId separates Arena's sourcing
 * accounts, which share a vendor and product name. If two quotes still match,
 * the one at the price the customer saw wins, else the cheapest.
 */
export function matchQuote(
  quotes: readonly RateQuote[],
  chosen: Pick<ServiceOption, "vendorId" | "productName" | "courierId" | "price">,
): RateQuote | null {
  const same = quotes.filter(
    (q) =>
      q.vendorId === chosen.vendorId &&
      q.productName === chosen.productName &&
      (q.courierId ?? null) === (chosen.courierId ?? null),
  );
  if (same.length === 0) return null;
  return (
    same.find((q) => samePrice(q.totalWithTax, chosen.price)) ??
    [...same].sort((a, b) => a.totalWithTax - b.totalWithTax)[0]
  );
}
