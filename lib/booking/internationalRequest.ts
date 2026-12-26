/**
 * The international rate request for a booking, built from the wizard's form
 * data. One builder for both sides: the Rates step quotes with it in the
 * browser, and createShipmentAction quotes again with it at payment
 * (lib/booking/requote.server.ts), so the two always ask the carrier the same
 * question.
 */

import type { BookingFormData } from "@/types/booking.types";
import type { RateRequest } from "@/lib/types";
import { COUNTRY_TO_ISO } from "@/utils/data";
import {
  boxesToRatePackages,
  totalActualWeight,
  totalBoxCount,
  totalDeclaredValue,
} from "@/lib/booking/cargo";

function toISO(country: string): string {
  if (!country) return "";
  if (country.length === 2) return country.toUpperCase();
  return COUNTRY_TO_ISO[country] ?? country.slice(0, 2).toUpperCase();
}

/**
 * Builds the rate request payload.
 *
 * Sends the real per-box `packages` array (one entry per line item, each
 * with its own per-box weight, dimensions and quantity). The adapters decide
 * per vendor how to consume it: Shipmozo takes the multi-box array natively;
 * Skart and Aramex collapse it to one chargeable weight via
 * lib/pricing/chargeableWeight (per-package max → sum). This replaces the old
 * "sum weight + largest single box" hack that mispriced mixed shipments.
 *
 * The legacy single `weight`/`quantity`/`dimensions` fields are still derived
 * as a fallback so any external consumer of the same shape keeps working, but
 * `packages` is the source of truth once present.
 *
 * `declaredValue` (total declared goods value) is sent for Shipmozo's customs
 * duty calculation.
 */
export function buildInternationalRateRequest(data: BookingFormData): RateRequest {
  const boxes = data.boxes;
  if (!boxes.length) throw new Error("At least one box is required.");

  const packages = boxesToRatePackages(boxes);

  const totalWeight = totalActualWeight(boxes);
  const totalPieces = totalBoxCount(boxes);
  const declaredValue = totalDeclaredValue(boxes);
  const firstDescription = boxes[0]?.contents[0]?.description || "General Cargo";

  return {
    origin: {
      city: data.consignor.city,
      pincode: data.consignor.postalCode,
      countryCode: toISO(data.consignor.country),
      country: data.consignor.country.toUpperCase(),
      line1: data.consignor.addressLine1,
    },
    destination: {
      city: data.consignee.city,
      pincode: data.consignee.postalCode,
      countryCode: toISO(data.consignee.country),
      country: data.consignee.country.toUpperCase(),
      line1: data.consignee.addressLine1,
    },
    shipment: {
      // Preferred multi-piece path.
      packages,
      declaredValue,
      description: firstDescription,
      // Legacy aggregate fallback (first box represents dimensions).
      weight: totalWeight,
      quantity: totalPieces,
      dimensions: {
        length: Math.max(Number(boxes[0]?.lengthCm) || 0, 1),
        width: Math.max(Number(boxes[0]?.widthCm) || 0, 1),
        height: Math.max(Number(boxes[0]?.heightCm) || 0, 1),
        unit: "cm" as const,
      },
    },
  };
}
