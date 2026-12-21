/**
 * lib/delipack/rateShape.ts
 * -----------------------------------------------------------------------------
 * The pure halves of Delipack rating through their Delhivery-compatible
 * freight estimate: a canonical rate request becomes a POST /freight/estimate
 * body, and the estimate becomes a canonical RateQuote tagged with the account
 * that priced it.
 *
 * No `server-only` import, so utils/delipack.test.ts can exercise it directly.
 *
 * ── CONFIRMED BY LIVE CALLS, 2026-12-21 ─────────────────────────────────────
 *   - Weight is the consignment TOTAL in grams; dimensions are per box line in
 *     cm with a box_count.
 *   - `total` is GST-inclusive; `price_breakup.pre_tax_freight_charges` and
 *     `price_breakup.gst` split it. Quote `total`, never a re-sum.
 *   - The two accounts bill different minimum weights (20 kg vs 10 kg) and the
 *     North account refuses an estimate without `rov_insurance`.
 *   - COD is priced (a `meta_charges.cod` line appears).
 */

import type {
  CanonicalChargeBreakdown,
  CanonicalRateRequest,
  RateQuote,
} from "@/lib/rate-adapters/core/types";
import type { RateErrorKind } from "@/lib/rate-adapters/core/errors";
import { normalizePackages } from "@/lib/pricing/chargeableWeight";
import { DELIPACK_MAX_BOXES } from "./bookingShape";
import type {
  DelipackFreightEstimateBody,
  DelipackFreightEstimateData,
  DelipackPincodeData,
} from "./types";

// --- CONFIG -------------------------------------------------------------------

/**
 * The name customers see on a Delipack quote. These are Delhivery B2B rates
 * (owner, 2026-10-31). Must stay a constant: a booking re-quotes the lane and
 * matches on the stored product name.
 */
export const DELIPACK_PRODUCT_NAME = "Delhivery";


const CURRENCY = "INR";
const PINCODE = /^\d{6}$/;
const RECONCILE_TOLERANCE = 0.5;

/** Bad input we can see before calling them. Never worth a round trip. */
export class DelipackRateInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DelipackRateInputError";
  }
}

// --- REQUEST ------------------------------------------------------------------

export function buildFreightEstimateBody(input: CanonicalRateRequest): DelipackFreightEstimateBody {
  const from = (input.origin.pincode ?? "").trim();
  const to = (input.destination.pincode ?? "").trim();
  if (!PINCODE.test(from) || !PINCODE.test(to)) {
    throw new DelipackRateInputError("Delipack needs 6-digit pickup and delivery pincodes.");
  }

  const packages = normalizePackages({
    packages: input.shipment.packages,
    weight: input.shipment.weight,
    quantity: input.shipment.quantity,
    dimensions: input.shipment.dimensions,
  });
  if (packages.length === 0) throw new DelipackRateInputError("Delipack needs at least one box.");

  let boxCount = 0;
  let totalKg = 0;
  const dimensions = packages.map((pkg) => {
    const dims = [pkg.lengthCm, pkg.widthCm, pkg.heightCm];
    if (!dims.every((d) => Number.isFinite(d) && d > 0)) {
      throw new DelipackRateInputError("Delipack needs the length, width and height of every box.");
    }
    if (!Number.isFinite(pkg.weightKg) || pkg.weightKg <= 0) {
      throw new DelipackRateInputError("Delipack needs a weight above zero for every box.");
    }
    const qty = Math.max(1, Math.trunc(pkg.quantity) || 1);
    boxCount += qty;
    totalKg += pkg.weightKg * qty;
    return {
      // Rounded up: their estimator takes integers, and a box declared smaller
      // than it is gets re-measured and surcharged at the hub.
      length_cm: Math.ceil(pkg.lengthCm),
      width_cm: Math.ceil(pkg.widthCm),
      height_cm: Math.ceil(pkg.heightCm),
      box_count: qty,
    };
  });

  if (boxCount > DELIPACK_MAX_BOXES) {
    throw new DelipackRateInputError(`Delipack takes at most ${DELIPACK_MAX_BOXES} boxes per LR.`);
  }

  const declared = input.shipment.declaredValue;
  const invAmount = typeof declared === "number" && Number.isFinite(declared) && declared > 0 ? round(declared, 2) : 0;
  const cod = input.shipment.paymentType === "COD";

  return {
    dimensions,
    weight_g: Math.max(1, Math.round(totalKg * 1000)),
    source_pin: from,
    consignee_pin: to,
    payment_mode: cod ? "cod" : "prepaid",
    ...(cod ? { cod_amount: round(input.shipment.codAmount ?? invAmount, 2) } : {}),
    inv_amount: invAmount,
    // Owner's risk. The booking sends the same (bookingShape.ts), so the price
    // quoted is the price billed. Required by the North account.
    rov_insurance: false,
    cheque_payment: false,
  };
}

// --- RESPONSE -----------------------------------------------------------------

/** Display names for the breakup fields. Unknown fields fold into "Other charges". */
const CHARGE_LINES: Array<[keyof NonNullable<DelipackFreightEstimateData["price_breakup"]>, string]> = [
  ["base_freight_charge", "Freight"],
  ["fuel_surcharge", "Fuel surcharge"],
  ["fuel_hike", "Fuel hike"],
  ["insurance_rov", "ROV charge"],
  ["fm", "First-mile charge"],
  ["lm", "Last-mile charge"],
  ["green", "Green tax"],
  ["appointment_charges", "Appointment delivery"],
  ["markup", "Markup"],
];

const META_LINES: Record<string, string> = {
  cod: "COD charge",
  handling: "Handling charge",
  sunday: "Sunday delivery",
  to_pay: "To-pay charge",
  pod: "POD charge",
  floor_delivery: "Floor delivery",
  mall_delivery: "Mall delivery",
  sp_dlv_area: "Special delivery area",
  csd: "CSD delivery",
};

/**
 * One account's estimate as our quote. [] for a body with no usable price: a
 * zero or missing total is a failed lookup, not a free shipment.
 */
export function mapFreightEstimate(
  data: DelipackFreightEstimateData | null | undefined,
  ctx: { vendorId: string; vendorName: string; accountKey: string; tatDays?: number | null },
): RateQuote[] {
  if (!data || typeof data !== "object") return [];
  const total = round(toNumber(data.total), 2);
  if (!(total > 0)) return [];

  const b = data.price_breakup ?? {};
  const gst = Math.max(0, round(toNumber(b.gst), 2));
  const preTaxRaw = toNumber(b.pre_tax_freight_charges);
  const preTax = preTaxRaw > 0 ? round(preTaxRaw, 2) : round(total - gst, 2);

  const charges: CanonicalChargeBreakdown[] = [];
  let itemised = 0;
  const push = (name: string, amount: number) => {
    const a = round(amount, 2);
    if (!a) return;
    charges.push({ name, amount: a, currency: CURRENCY });
    itemised += a;
  };

  for (const [field, name] of CHARGE_LINES) push(name, toNumber(b[field]));
  push("ODA charge", toNumber(b.oda?.fm) + toNumber(b.oda?.lm));

  // `other_handling_charges` is the sum of meta_charges, so itemise the meta
  // lines and let it go, or the COD fee would be counted twice.
  let metaTotal = 0;
  for (const [key, value] of Object.entries(b.meta_charges ?? {})) {
    const amount = toNumber(value);
    if (!amount) continue;
    metaTotal += amount;
    push(META_LINES[key] ?? "Other charges", amount);
  }
  const otherHandling = toNumber(b.other_handling_charges);
  if (otherHandling - metaTotal > RECONCILE_TOLERANCE) push("Handling charges", otherHandling - metaTotal);

  const gap = round(preTax - itemised, 2);
  if (Math.abs(gap) > RECONCILE_TOLERANCE) push("Other charges", gap);

  if (gst > 0) charges.push({ name: "GST", amount: gst, currency: CURRENCY, taxAmount: gst });

  const tat = toNumber(ctx.tatDays);

  return [
    {
      vendorId: ctx.vendorId,
      vendorName: ctx.vendorName,
      productName: DELIPACK_PRODUCT_NAME,
      currency: CURRENCY,
      totalWithTax: total,
      totalWithoutTax: preTax,
      tatDays: tat > 0 ? Math.round(tat) : 0,
      charges,
      // The ACCOUNT that priced it. Persisted onto the shipment and read back
      // by the booking adapter, so the LR goes on the account that quoted.
      courierId: ctx.accountKey,
    },
  ];
}

// --- SERVICEABILITY ------------------------------------------------------------

/**
 * Whether a pincode-service reply says Delhivery B2B serves the pincode.
 * Live shape: `pincode_serviceability_data: [{ pincode, payment_type, oda }]`,
 * where payment_type is a JSON-encoded list such as ["Pre-paid","COD",...].
 * "unknown" when the reply does not say, so a shape change never hides a lane.
 */
export function readServiceability(
  data: DelipackPincodeData | null | undefined,
  opts: { needCod: boolean },
): "served" | "unserved" | "unknown" {
  const rows = data?.pincode_serviceability_data;
  if (!Array.isArray(rows)) return "unknown";
  if (rows.length === 0) return "unserved";
  if (!opts.needCod) return "served";
  const types = rows.map((r) => String(r?.payment_type ?? "")).join(" ").toLowerCase();
  if (!types.trim()) return "unknown";
  return types.includes("cod") ? "served" : "unserved";
}

// --- ERRORS -------------------------------------------------------------------

export interface DelipackErrorVerdict {
  kind: RateErrorKind;
  /** True when the right response is an empty quote list, not an error. */
  unserviceable: boolean;
  retriable: boolean;
}

/**
 * How to act on a failed estimate. Delhivery has no error codes, only an HTTP
 * status and a message, so "this lane is not served" is read off the message:
 * live, an unserved pincode answers 400 "pin: 999999 is not serviceable."
 */
export function classifyDelipackRateError(status: number | undefined, message: string): DelipackErrorVerdict {
  const m = message.toLowerCase();
  if (/not serviceable|non[- ]?serviceable|no rate|rate not found|not service/.test(m)) {
    return { kind: "NO_SERVICE", unserviceable: true, retriable: false };
  }
  if (status === 401 || status === 403) return { kind: "AUTH_ERROR", unserviceable: false, retriable: false };
  if (status === 429) return { kind: "RATE_LIMITED", unserviceable: false, retriable: true };
  if (status === 408 || status === 504) return { kind: "TIMEOUT", unserviceable: false, retriable: true };
  if (status === undefined || status >= 500) return { kind: "VENDOR_ERROR", unserviceable: false, retriable: true };
  return { kind: "VENDOR_ERROR", unserviceable: false, retriable: false };
}

// --- HELPERS ------------------------------------------------------------------

function toNumber(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (typeof value === "string" && value.trim()) {
    const n = Number(value.replace(/,/g, ""));
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

function round(value: number, places: number): number {
  const f = 10 ** places;
  return Math.round(value * f) / f;
}
