// -----------------------------------------------------------------------------
// lib/types.ts
//
// Canonical client-side types. These mirror lib/adapters/core/types.ts exactly
// so the form payload and result rendering stay in sync with the adapter layer.
// -----------------------------------------------------------------------------

// -- Request -------------------------------------------------------------------

export interface Address {
  city: string;
  pincode: string;
  countryCode: string; // ISO 3166-1 alpha-2, e.g. "IN", "AU"
  line1?: string;
  country?: string; // Full country name — Aramex requires this
}

export interface Dimensions {
  length: number;
  width: number;
  height: number;
  unit: "cm" | "in";
}

/**
 * One physical box line. `weightKg` is per-box; dims are always centimetres
 * (convert inches at the form boundary). Mirrors CanonicalPackage in
 * lib/pricing/chargeableWeight.ts.
 */
export interface ShipmentPackage {
  quantity: number;
  weightKg: number;
  lengthCm: number;
  widthCm: number;
  heightCm: number;
}

export interface Shipment {
  // Legacy single-package fields (weight = TOTAL). Kept for backward compat;
  // when `packages` is set it is the source of truth.
  weight: number;    // kg
  quantity: number;
  dimensions: Dimensions;
  description: string;

  /** Preferred multi-piece shape — one entry per distinct box line. */
  packages?: ShipmentPackage[];
  /** Declared goods value (shipment currency) — needed by Shipmozo for duty. */
  declaredValue?: number;

  /**
   * Cash on delivery, domestic only. Couriers charge a collection fee that
   * varies by courier, so a COD shipment has to be priced as COD rather than
   * quoted prepaid and switched afterwards. Defaults to prepaid when omitted.
   */
  paymentType?: "PREPAID" | "COD";
  /** What the courier collects from the receiver. Only read when paymentType is "COD". */
  codAmount?: number;
}

/**
 * The rate calculator's request shape, shared by the two server actions.
 *
 * It used to be "the body sent to POST /api/rates". That route is gone, and the
 * partner API that replaced it has a validated shape of its own
 * (lib/publicApi/schema.ts) so that a refactor here cannot silently become a
 * breaking change for an external integrator.
 */
export interface RateRequest {
  origin: Address;
  destination: Address;
  shipment: Shipment;
}

// -- Response ------------------------------------------------------------------

export interface Charge {
  name: string;
  amount: number;
  currency: string;
  taxAmount?: number;
}

export interface RateQuote {
  vendorId: string;      // "skart" | "aramex" | …
  vendorName: string;    // "sKart Express" | "Aramex" | …
  productName: string;   // "DHL Express" | "Aramex Priority Parcel Express" | …
  currency: string;      // "INR" | "USD" | …
  totalWithTax: number;
  totalWithoutTax: number;
  tatDays: number;
  charges: Charge[];
  /** Vendor's own courier/service id, when exposed (Shipmozo domestic). */
  courierId?: string | null;
}

export interface VendorError {
  vendorId: string;
  vendorName: string;
  message: string;
}

/** What the rate calculator actions return. See the note on RateRequest. */
export interface RateResponse {
  success: boolean;
  quotes: RateQuote[];
  vendorErrors: VendorError[];
}

// -- Vendor registry (mirrors lib/adapters/vendors/index.ts registrations) -----

export const AVAILABLE_VENDORS = [
  { id: "skart",  label: "sKart Express" },
  { id: "aramex", label: "Aramex"        },
  { id: "shipmozo", label: "Shipmozo"      },
  { id: "shipglobal", label: "ShipGlobal"  },
] as const;

export type VendorId = (typeof AVAILABLE_VENDORS)[number]["id"];

// -- Domestic calculator vendors -----------------------------------------------
// The carriers queried by the DOMESTIC rate calculator. These map to the
// separate domestic adapter registry (lib/rate-adapters/vendors/domestic.index).
// An adapter returns many courier options as individual quotes under one vendor
// id; add another entry here only when another domestic adapter ships.
//
// This list must stay in step with what that registry actually registers. An id
// here with no registered adapter is a filter checkbox that quietly returns
// nothing; an adapter with no id here can never be filtered to.
//
// When more than one aggregator is registered, the same underlying courier can
// appear twice at different prices — a Delhivery quoted via two aggregators is
// two real, separately purchasable options, and the cheaper one wins on sort.
// That is the point of sourcing from several, not a duplicate to collapse.
/**
 * Carriers the DOMESTIC RATE CALCULATOR may be asked to price. This is a
 * quoting list, not a booking list: SpeedoPost quotes here but has no booking
 * adapter, so the booking surfaces pin their own narrower lists
 * (DOMESTIC_BOOKABLE_VENDOR_IDS, FIRST_MILE_VENDOR_IDS). See the block in
 * lib/rate-adapters/vendors/domestic.index.ts.
 */
export const DOMESTIC_CALCULATOR_VENDORS = [
  { id: "shipmozo", label: "Shipmozo" },
  { id: "speedopost", label: "SpeedoPost" },
  // Delhivery B2B (LTL) via Delipack. See lib/rate-adapters/vendors/domestic.index.ts.
  { id: "delipack", label: "Delipack" },
] as const;

export type DomesticCalculatorVendorId =
  (typeof DOMESTIC_CALCULATOR_VENDORS)[number]["id"];

/** Which calculator a request belongs to — threaded through the shared store. */
export type RateScope = "international" | "domestic";