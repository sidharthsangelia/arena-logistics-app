/**
 * Booking seeds: a booking started from something the customer already has,
 * instead of a blank form (docs/uiUxReview.md 7.11).
 *
 *   - rate:    a rate card. Route, boxes and the chosen service carry over.
 *   - rebook:  a past shipment (Book again). Addresses, boxes and contents.
 *   - address: an address book entry (Ship to this address). The receiver.
 *
 * Each builder returns the part of BookingFormData it knows. The server action
 * (actions/book/bookingSeed.action.ts) loads and checks the source, writes the
 * result as the user's booking draft, and the wizard resumes it like any
 * draft. Pure functions, so they are tested on their own
 * (utils/bookingSeed.test.ts).
 *
 * What never carries: a price that is charged. A rate seed keeps the service
 * the customer picked as `seedRate`, a preference shown first on the Rates
 * step. The Rates step quotes again and Pay checks again on the server.
 */

import { nanoid } from "nanoid";

import type {
  BookingFormData,
  BookingOrgContext,
  BoxContentItem,
  CargoBox,
  ClientSummary,
  ConsignorForm,
  ServiceOption,
  ShipmentTypeValue,
} from "@/types/booking.types";
import type { RateQuote, RateRequest } from "@/lib/types";
import { COUNTRY_TO_ISO } from "@/utils/data";
import { quoteToServiceOption } from "@/lib/booking/serviceOption";
import { CSB4_MAX_VALUE } from "@/lib/booking/cargo";
import {
  EMPTY_CONSIGNOR,
  clientToConsignor,
  hasSavedProfile,
  selfToConsignor,
} from "@/lib/booking/consignorPrefill";

/** The step a seeded draft opens on: Sender. Type is already answered. */
export const SEED_START_STEP = 1;

const EMPTY_PARTY: ConsignorForm = { ...EMPTY_CONSIGNOR, country: "" };

/** "AE" (or "UNITED ARAB EMIRATES") to the name the wizard's country picker uses. */
export function countryNameFor(isoOrName: string): string {
  const raw = (isoOrName ?? "").trim();
  if (!raw) return "";
  const upper = raw.toUpperCase();
  for (const [name, iso] of Object.entries(COUNTRY_TO_ISO)) {
    if (iso.toUpperCase() === upper || name.toUpperCase() === upper) return name;
  }
  return raw;
}

function blankContent(unitValue = 0): BoxContentItem {
  return { id: nanoid(), description: "", hsCode: "", quantity: 1, unitValue };
}

/** CSB-IV below the threshold, CSB-V at or above it, as the Items step decides. */
function shipmentTypeFor(declaredValue: number | null | undefined): ShipmentTypeValue {
  return (declaredValue ?? 0) >= CSB4_MAX_VALUE ? "CSB5" : "CSB4";
}

/**
 * The sender and pickup blocks for the customer's own booking. When the rate
 * was asked from a different pincode than the saved profile, the parcel
 * leaves from there, so that pincode becomes a separate pickup address.
 */
function selfSender(
  self: BookingOrgContext["self"],
  origin: { pincode: string; city: string } | null,
): Pick<BookingFormData, "consignor" | "pickup" | "pickupSameAsSender"> {
  const saved = hasSavedProfile(self) ? selfToConsignor(self) : null;
  if (!origin) {
    const consignor = saved ?? EMPTY_CONSIGNOR;
    return { consignor, pickup: consignor, pickupSameAsSender: true };
  }
  if (!saved) {
    const consignor = { ...EMPTY_CONSIGNOR, city: origin.city, postalCode: origin.pincode };
    return { consignor, pickup: consignor, pickupSameAsSender: true };
  }
  if (saved.postalCode.trim() === origin.pincode.trim()) {
    return { consignor: saved, pickup: saved, pickupSameAsSender: true };
  }
  return {
    consignor: saved,
    pickup: {
      ...EMPTY_CONSIGNOR,
      contactName: saved.contactName,
      phone: saved.phone,
      email: saved.email,
      city: origin.city,
      postalCode: origin.pincode,
    },
    pickupSameAsSender: false,
  };
}

// ---------------------------------------------------------------------------
// Rate card
// ---------------------------------------------------------------------------

export interface RateSeedBox {
  quantity: number;
  weightKg: number;
  lengthCm: number;
  widthCm: number;
  heightCm: number;
}

export interface RateSeed {
  mode: "INTERNATIONAL" | "DOMESTIC";
  origin: { pincode: string; city: string };
  /** ISO code or country name; India for domestic. */
  destination: { country: string; pincode: string; city: string };
  boxes: RateSeedBox[];
  /** Invoice value the rate was asked with, when the form had one. */
  declaredValue: number | null;
  /** The card the customer pressed Book on. */
  service: ServiceOption;
}

/**
 * A rate card's seed, from the request that produced the results and the
 * quote the customer pressed Book on. `packages` is the request's source of
 * truth; the legacy single-box fields are the fallback.
 */
export function rateSeedFrom(
  request: RateRequest,
  quote: RateQuote,
  mode: RateSeed["mode"],
): Extract<BookingSeedInput, { kind: "rate" }> {
  const s = request.shipment;
  const boxes: RateSeedBox[] =
    s.packages && s.packages.length > 0
      ? s.packages.map((p) => ({
          quantity: p.quantity,
          weightKg: p.weightKg,
          lengthCm: p.lengthCm,
          widthCm: p.widthCm,
          heightCm: p.heightCm,
        }))
      : [
          {
            quantity: Math.max(1, s.quantity || 1),
            weightKg: s.weight / Math.max(1, s.quantity || 1),
            lengthCm: s.dimensions.length,
            widthCm: s.dimensions.width,
            heightCm: s.dimensions.height,
          },
        ];
  return {
    kind: "rate",
    mode,
    origin: { pincode: request.origin.pincode, city: request.origin.city },
    destination: {
      country: request.destination.countryCode || request.destination.country || "",
      pincode: request.destination.pincode,
      city: request.destination.city,
    },
    boxes,
    declaredValue: typeof s.declaredValue === "number" && s.declaredValue > 0 ? s.declaredValue : null,
    service: quoteToServiceOption(quote),
  };
}

export function formDataFromRate(
  seed: RateSeed,
  self: BookingOrgContext["self"],
): Partial<BookingFormData> {
  const isDomestic = seed.mode === "DOMESTIC";
  const single = seed.boxes.length === 1 && seed.boxes[0].quantity === 1;

  const boxes: CargoBox[] = seed.boxes.map((b) => ({
    id: nanoid(),
    quantity: Math.max(1, Math.trunc(b.quantity) || 1),
    weightKg: b.weightKg,
    lengthCm: Math.round(b.lengthCm * 100) / 100,
    widthCm: Math.round(b.widthCm * 100) / 100,
    heightCm: Math.round(b.heightCm * 100) / 100,
    // One parcel quoted with a value: the value is that parcel's. With several
    // boxes we cannot know the split, so the customer enters it per item.
    contents: [blankContent(single && seed.declaredValue ? seed.declaredValue : 0)],
  }));

  return {
    mode: seed.mode,
    shipmentOwnerMode: "SELF",
    selectedClient: null,
    ...selfSender(self, seed.origin),
    consignee: {
      ...EMPTY_PARTY,
      country: isDomestic ? "India" : countryNameFor(seed.destination.country),
      city: seed.destination.city,
      postalCode: seed.destination.pincode,
    },
    shipmentType: isDomestic ? "CSB4" : shipmentTypeFor(seed.declaredValue),
    boxes,
    selectedService: null,
    seedRate: seed.service,
    seed: { kind: "rate" },
  };
}

// ---------------------------------------------------------------------------
// Book again
// ---------------------------------------------------------------------------

export interface SeedAddress {
  label?: string | null;
  contactName: string | null;
  companyName: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  line1: string;
  line2: string | null;
  city: string;
  state: string | null;
  postalCode: string;
  country: string;
}

export function addressToParty(a: SeedAddress): ConsignorForm {
  return {
    contactName: a.contactName ?? "",
    companyName: a.companyName ?? "",
    email: a.contactEmail ?? "",
    phone: a.contactPhone ?? "",
    addressLine1: a.line1,
    addressLine2: a.line2 ?? "",
    city: a.city,
    state: a.state ?? "",
    postalCode: a.postalCode,
    country: countryNameFor(a.country),
  };
}

export interface RebookSource {
  shipmentNumber: string;
  mode: "INTERNATIONAL" | "DOMESTIC";
  shipmentType: ShipmentTypeValue | null;
  pickupIncluded: boolean;
  codEnabled: boolean;
  currency: string;
  client: ClientSummary | null;
  pickupAddress: SeedAddress;
  deliveryAddress: SeedAddress;
  billingAddress: SeedAddress | null;
  packages: {
    quantity: number;
    lengthCm: number;
    widthCm: number;
    heightCm: number;
    weightKg: number;
    contents: { description: string; hsCode: string | null; quantity: number; unitValue: number }[];
  }[];
}

export function formDataFromShipment(src: RebookSource): Partial<BookingFormData> {
  const consignor = addressToParty(src.pickupAddress);
  const consignee = addressToParty(src.deliveryAddress);
  const billing = src.billingAddress ? addressToParty(src.billingAddress) : null;

  return {
    mode: src.mode,
    shipmentOwnerMode: src.client ? "EXISTING_CLIENT" : "SELF",
    selectedClient: src.client,
    consignor,
    pickup: consignor,
    pickupSameAsSender: true,
    consignee,
    billingSameAsDelivery: !billing,
    ...(billing ? { billing } : {}),
    shipmentType: src.shipmentType ?? "CSB4",
    // Asked again: door pickup is priced on its own step for this booking.
    pickupIncluded: src.mode === "INTERNATIONAL" ? src.pickupIncluded : false,
    codEnabled: src.mode === "DOMESTIC" ? src.codEnabled : false,
    currency: src.currency || "INR",
    boxes: src.packages.map((p) => ({
      id: nanoid(),
      quantity: Math.max(1, p.quantity),
      lengthCm: p.lengthCm,
      widthCm: p.widthCm,
      heightCm: p.heightCm,
      weightKg: p.weightKg,
      contents:
        p.contents.length > 0
          ? p.contents.map((c) => ({
              id: nanoid(),
              description: c.description,
              hsCode: c.hsCode ?? "",
              quantity: c.quantity,
              unitValue: c.unitValue,
            }))
          : [blankContent()],
    })),
    selectedService: null,
    firstMile: null,
    seedRate: null,
    seed: { kind: "rebook", shipmentNumber: src.shipmentNumber },
  };
}

// ---------------------------------------------------------------------------
// Ship to this address
// ---------------------------------------------------------------------------

export function formDataFromAddress(
  address: SeedAddress,
  self: BookingOrgContext["self"],
  client: ClientSummary | null,
): Partial<BookingFormData> {
  const consignee = addressToParty(address);
  const isDomestic = consignee.country.trim().toLowerCase() === "india";
  const sender = client
    ? (() => {
        const c = clientToConsignor(client);
        return { consignor: c, pickup: c, pickupSameAsSender: true };
      })()
    : selfSender(self, null);

  return {
    mode: isDomestic ? "DOMESTIC" : "INTERNATIONAL",
    shipmentOwnerMode: client ? "EXISTING_CLIENT" : "SELF",
    selectedClient: client,
    ...sender,
    consignee,
    seedRate: null,
    seed: {
      kind: "address",
      label: address.label?.trim() || address.contactName?.trim() || address.city,
    },
  };
}

// ---------------------------------------------------------------------------
// What the browser sends to start one (actions/book/bookingSeed.action.ts)
// ---------------------------------------------------------------------------

/**
 * Kept here, not in the action file: a "use server" module may only export
 * async functions (Turbopack treats every export as an action).
 */
export type BookingSeedInput =
  | ({ kind: "rate" } & RateSeed)
  | { kind: "rebook"; shipmentId: string }
  | { kind: "address"; addressId: string };

export type StartBookingResult =
  | { started: true }
  /** An unfinished booking exists; ask before replacing it. */
  | { started: false; conflict: { label: string | null } };

/** Words for the unfinished booking, for the replace question. */
export function draftLabel(data: unknown): string | null {
  const d = (data ?? {}) as Partial<BookingFormData>;
  const city = d.consignee?.city?.trim();
  const country = d.consignee?.country?.trim();
  if (city && country && d.mode !== "DOMESTIC") return `${city}, ${country}`;
  return city || country || null;
}
