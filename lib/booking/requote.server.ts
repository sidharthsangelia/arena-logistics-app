import "server-only";

/**
 * Re-quotes a booking at payment so the price charged is one the server got
 * from the carrier, never the one the browser posted.
 *
 * Why this exists: createShipmentAction used to debit `selectedService.price`
 * as sent, after checking only that it was a number, so an edited request
 * could book for nothing. The product decision (docs/uiUxReview.md 7.11) is
 * that nothing the browser says about a price is believed: at Pay we ask the
 * carrier again for the exact service the customer chose, with the booking's
 * own addresses and boxes, and the org markup applied here.
 *
 * Three outcomes besides "same price":
 *   - PRICE_CHANGED: the fresh price differs in either direction. Nothing is
 *     charged; the customer sees old and new and confirms (always ask).
 *   - SERVICE_UNAVAILABLE: the carrier no longer offers that service for these
 *     details. Nothing is charged; they pick another.
 *   - QUOTE_FAILED: the carrier did not answer. Nothing is charged; a price is
 *     never guessed.
 *
 * Only the chosen vendor is asked, so a payment costs one carrier call per leg,
 * not the whole fan-out the Rates step does.
 */

import { getOrgMarkupPercent } from "@/utils/tenant";
import { isArenaOrgId } from "@/lib/branding/isArenaOrg.server";
import { getRates } from "@/lib/services/rate-calculator.service";
import { domesticAdapterRegistry } from "@/lib/rate-adapters/vendors/domestic.index";
import { quoteToServiceOption } from "@/lib/booking/serviceOption";
import { buildInternationalRateRequest } from "@/lib/booking/internationalRequest";
import {
  buildDomesticRateRequest,
  DOMESTIC_BOOKABLE_VENDOR_IDS,
} from "@/lib/booking/domesticRequest";
import {
  buildFirstMileRequest,
  FIRST_MILE_VENDOR_IDS,
  resolveFirstMileHub,
} from "@/lib/booking/firstMile";
import type { RateRequest } from "@/lib/types";
import type { BookingFormData, ServiceOption } from "@/types/booking.types";

/** How long a carrier gets to answer at Pay before we give up. */
export const REQUOTE_TIMEOUT_MS = 30_000;

import { matchQuote, samePrice } from "@/lib/booking/priceCheck";
import type { PriceChange, RequoteResult } from "@/lib/booking/priceCheck";

type LegOutcome =
  | { ok: true; option: ServiceOption }
  | { ok: false; kind: "SERVICE_UNAVAILABLE" | "QUOTE_FAILED" };

async function requoteLeg(
  chosen: ServiceOption,
  request: RateRequest,
  opts: {
    allowedVendors: readonly string[] | null;
    domestic: boolean;
    markupPercent: number;
    showSourcingAccounts: boolean;
  },
): Promise<LegOutcome> {
  if (opts.allowedVendors && !opts.allowedVendors.includes(chosen.vendorId)) {
    return { ok: false, kind: "SERVICE_UNAVAILABLE" };
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      getRates(request, {
        vendorIds: [chosen.vendorId] as never,
        markupPercent: opts.markupPercent,
        showSourcingAccounts: opts.showSourcingAccounts,
        ...(opts.domestic ? { registry: domesticAdapterRegistry } : {}),
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Carrier quote timed out")), REQUOTE_TIMEOUT_MS);
      }),
    ]);

    const match = matchQuote(result.quotes, chosen);
    if (match) return { ok: true, option: quoteToServiceOption(match) };

    // No match. If the vendor answered with quotes, the service is simply not
    // offered for these details any more. If it answered with nothing but an
    // error, we do not know, so we do not claim it is gone.
    const vendorFailed =
      result.quotes.length === 0 &&
      (result.vendorErrors ?? []).length > 0;
    return { ok: false, kind: vendorFailed ? "QUOTE_FAILED" : "SERVICE_UNAVAILABLE" };
  } catch {
    return { ok: false, kind: "QUOTE_FAILED" };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Asks the carrier again for every priced leg of this booking.
 * `clerkOrgId` is the caller's org as resolved on the server.
 */
export async function requoteBooking(
  data: BookingFormData,
  clerkOrgId: string,
): Promise<RequoteResult> {
  const isDomestic = data.mode === "DOMESTIC";
  const chosen = data.selectedService;
  if (!chosen) return { ok: false, kind: "SERVICE_UNAVAILABLE", leg: "service" };

  const markupPercent = (await getOrgMarkupPercent(clerkOrgId)) ?? 30;
  const showSourcingAccounts = isArenaOrgId(clerkOrgId);

  let serviceRequest: RateRequest;
  try {
    serviceRequest = isDomestic
      ? buildDomesticRateRequest(data)
      : buildInternationalRateRequest(data);
  } catch {
    return { ok: false, kind: "SERVICE_UNAVAILABLE", leg: "service" };
  }

  const wantsFirstMile = !isDomestic && data.pickupIncluded && !!data.firstMile;
  const hub = wantsFirstMile ? resolveFirstMileHub(data) : null;
  if (wantsFirstMile && !hub) return { ok: false, kind: "SERVICE_UNAVAILABLE", leg: "firstMile" };

  // Both legs at once: they are independent, and Pay should wait once.
  const [serviceOutcome, firstMileOutcome] = await Promise.all([
    requoteLeg(chosen, serviceRequest, {
      allowedVendors: isDomestic ? DOMESTIC_BOOKABLE_VENDOR_IDS : null,
      domestic: isDomestic,
      markupPercent,
      showSourcingAccounts,
    }),
    wantsFirstMile && hub
      ? requoteLeg(data.firstMile!, buildFirstMileRequest(data, hub), {
          allowedVendors: FIRST_MILE_VENDOR_IDS,
          domestic: true,
          markupPercent,
          showSourcingAccounts,
        })
      : Promise.resolve(null),
  ]);

  if (!serviceOutcome.ok) return { ok: false, kind: serviceOutcome.kind, leg: "service" };
  if (firstMileOutcome && !firstMileOutcome.ok) {
    return { ok: false, kind: firstMileOutcome.kind, leg: "firstMile" };
  }

  const service = serviceOutcome.option;
  const firstMile = firstMileOutcome?.ok ? firstMileOutcome.option : null;

  const changes: PriceChange[] = [];
  if (!samePrice(service.price, chosen.price)) {
    changes.push({ leg: "service", was: Number(chosen.price), now: service });
  }
  if (firstMile && data.firstMile && !samePrice(firstMile.price, data.firstMile.price)) {
    changes.push({ leg: "firstMile", was: Number(data.firstMile.price), now: firstMile });
  }

  if (changes.length > 0) return { ok: false, kind: "PRICE_CHANGED", changes, service, firstMile };
  return { ok: true, service, firstMile };
}
