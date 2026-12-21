/**
 * lib/delipack/bookingShape.ts
 * -----------------------------------------------------------------------------
 * The pure halves of booking through Delipack's Delhivery-compatible LTL API:
 * our booking becomes their warehouse, manifest and pickup payloads, and their
 * replies become job ids, LR numbers, waybills and label URLs.
 *
 * No `server-only`, so utils/delipack.test.ts exercises it directly.
 *
 * ── WHY THE READERS SEARCH INSTEAD OF INDEXING ──────────────────────────────
 * Delhivery's portal documents every request field and NO success response.
 * The manifest, manifest-status, LR-track and label bodies have never been
 * seen by us. So each reader looks for the value under the names Delhivery
 * uses elsewhere, a few levels deep, and a reader that finds nothing returns
 * null for the adapter to fail loudly on. Tighten these from the first live
 * responses, which the adapter logs in full.
 */

import type { CanonicalBookingRequest } from "@/lib/booking-adapters/core/types";
import { isDelipackAccountKey } from "./accountKeys";
import type {
  DelipackEnvelope,
  DelipackManifestFields,
  DelipackPickupBody,
  DelipackWarehouseBody,
} from "./types";

/** Delhivery refuses an LR of more boxes than this (portal FAQ). */
export const DELIPACK_MAX_BOXES = 999;
/** Their limit on a shipment description. */
const MAX_DESCRIPTION = 300;

/** Booking data we can see is unusable before calling them. */
export class DelipackBookingDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DelipackBookingDataError";
  }
}

// --- ACCOUNT-SCOPED IDS -----------------------------------------------------------

/**
 * Ids we persist for a Delipack booking (warehouse, order) carry the account
 * they live on, as "<account>|<value>", because every later call must go to
 * the same account. The AWB (the LR number) stays bare: customers see it.
 */
const ACCOUNT_SEP = "|";

export function joinAccountRef(accountKey: string, value: string): string {
  return `${accountKey}${ACCOUNT_SEP}${value}`;
}

/** "<account>|<value>" → parts. A bare value has no account. */
export function splitAccountRef(ref: string | null | undefined): { accountKey: string | null; value: string } {
  const raw = (ref ?? "").trim();
  const i = raw.indexOf(ACCOUNT_SEP);
  if (i > 0 && isDelipackAccountKey(raw.slice(0, i))) {
    return { accountKey: raw.slice(0, i), value: raw.slice(i + 1) };
  }
  return { accountKey: null, value: raw };
}

// --- ERRORS -------------------------------------------------------------------

/** The human reason in an error envelope, whatever shape it arrived in. */
export function describeEnvelopeError(body: DelipackEnvelope<unknown> | null | undefined): string {
  if (!body || typeof body !== "object") return "";
  const err = body.error;
  if (typeof err === "string" && err.trim()) return err.trim();
  if (err && typeof err === "object" && typeof err.message === "string") return err.message.trim();
  if (typeof body.message === "string") return body.message.trim();
  const data = body.data as Record<string, unknown> | undefined;
  if (data && typeof data === "object") {
    const msg = data.message ?? data.error ?? data.errors;
    if (typeof msg === "string") return msg.trim();
    if (msg) return JSON.stringify(msg).slice(0, 300);
  }
  return "";
}

/** A refusal that means the warehouse name is already registered. */
export function isAlreadyExistsMessage(message: string): boolean {
  const m = message.toLowerCase();
  return m.includes("already exist") || m.includes("already registered") || m.includes("duplicate");
}

/** A refusal that means a pickup is already booked from that warehouse that day. */
export function isPickupAlreadyBookedMessage(message: string): boolean {
  const m = message.toLowerCase();
  return m.includes("already") && (m.includes("pickup") || m.includes("pur"));
}

// --- SMALL HELPERS --------------------------------------------------------------

function digits(value: string | null | undefined): string {
  return (value ?? "").replace(/\D/g, "");
}

/** Indian mobile as the 10 digits Delhivery validates, dropping a +91 / 0. */
export function delipackPhone(value: string | null | undefined): string {
  const d = digits(value);
  return d.length > 10 ? d.slice(-10) : d;
}

function joinAddress(...parts: Array<string | null | undefined>): string {
  return parts
    .map((p) => (p ?? "").trim())
    .filter(Boolean)
    .join(", ");
}

/** FNV-1a, 32 bit, hex. Stable and dependency-free; not a security hash. */
function fnv1a(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

// --- WAREHOUSE ---------------------------------------------------------------------

/**
 * The warehouse name for a pickup address.
 *
 * Derived from the address itself, so the same sender at the same address
 * reuses one warehouse across bookings, and a changed address gets a new one.
 * That matters at Delhivery: a warehouse has ONE pickup a day, and an
 * "already exists" refusal can safely be read as "use it", because the name
 * cannot collide with a different address.
 */
export function delipackWarehouseName(request: CanonicalBookingRequest): string {
  const p = request.pickup;
  const fingerprint = [
    p.contactName,
    p.companyName,
    delipackPhone(p.phone),
    p.line1,
    p.line2,
    p.city,
    p.state,
    digits(p.postalCode),
  ]
    .map((s) => (s ?? "").trim().toLowerCase().replace(/\s+/g, " "))
    .join("|");
  return `ARENA-${digits(p.postalCode)}-${fnv1a(fingerprint)}`;
}

export function buildWarehouseBody(request: CanonicalBookingRequest): DelipackWarehouseBody {
  const p = request.pickup;
  const phone = delipackPhone(p.phone);
  const pin = digits(p.postalCode);
  if (pin.length !== 6) {
    throw new DelipackBookingDataError("The pickup address needs a 6-digit pincode.");
  }
  if (phone.length !== 10) {
    throw new DelipackBookingDataError("The pickup contact needs a 10-digit phone number.");
  }
  const address = joinAddress(p.companyName, p.line1, p.line2);
  if (!address) throw new DelipackBookingDataError("The pickup address is empty.");

  return {
    name: delipackWarehouseName(request),
    pin_code: pin,
    city: p.city?.trim() || undefined,
    state: p.state?.trim() || undefined,
    country: "India",
    address_details: {
      address,
      contact_person: p.contactName?.trim() || undefined,
      phone_number: phone,
      email: p.email?.trim() || undefined,
    },
    same_as_fwd_add: true,
  };
}

// --- MANIFEST ------------------------------------------------------------------------

export function buildManifestFields(
  request: CanonicalBookingRequest,
  warehouseName: string,
): DelipackManifestFields {
  const d = request.delivery;
  const zip = digits(d.postalCode);
  const phone = delipackPhone(d.phone);
  if (zip.length !== 6) throw new DelipackBookingDataError("The delivery address needs a 6-digit pincode.");
  if (phone.length !== 10) {
    throw new DelipackBookingDataError("The receiver needs a 10-digit phone number.");
  }

  const boxCount = request.parcels.reduce((n, p) => n + Math.max(1, Math.trunc(p.quantity) || 1), 0);
  if (boxCount < 1) throw new DelipackBookingDataError("The booking has no boxes.");
  if (boxCount > DELIPACK_MAX_BOXES) {
    throw new DelipackBookingDataError(`Delhivery B2B takes at most ${DELIPACK_MAX_BOXES} boxes per LR.`);
  }

  for (const p of request.parcels) {
    if (![p.lengthCm, p.widthCm, p.heightCm].every((v) => Number.isFinite(v) && v > 0)) {
      throw new DelipackBookingDataError("Every box needs a length, width and height.");
    }
  }

  const weightG = Math.round(request.totalActualWeightKg * 1000);
  if (!(weightG > 0)) throw new DelipackBookingDataError("The booking has no weight.");

  const declared = Math.round(request.declaredValue * 100) / 100;
  if (!(declared > 0)) {
    throw new DelipackBookingDataError("Delhivery B2B needs an invoice value above zero.");
  }

  const cod = request.payment.type === "COD";
  const codAmount = cod ? Math.round((request.payment.codAmount ?? declared) * 100) / 100 : undefined;

  const description =
    request.items
      .map((i) => i.name?.trim())
      .filter(Boolean)
      .join(", ")
      .slice(0, MAX_DESCRIPTION) || "General goods";

  return {
    pickup_location_name: warehouseName,
    payment_mode: cod ? "cod" : "prepaid",
    cod_amount: codAmount,
    weight: weightG,
    dropoff_location: {
      consignee_name: (d.companyName?.trim() || d.contactName.trim()).slice(0, 100),
      address: joinAddress(d.line1, d.line2),
      city: d.city.trim(),
      state: d.state.trim(),
      zip,
      phone,
      email: d.email?.trim() || undefined,
    },
    shipment_details: [
      {
        // Our shipment number, so their panel and reports carry our reference.
        order_id: request.displayReference,
        box_count: boxCount,
        description,
        weight: weightG,
        waybills: [],
        master: false,
      },
    ],
    dimensions: request.parcels.map((p) => ({
      box_count: Math.max(1, Math.trunc(p.quantity) || 1),
      // Rounded up: a box declared smaller than it is gets re-measured and
      // surcharged at the hub.
      length: Math.ceil(p.lengthCm),
      width: Math.ceil(p.widthCm),
      height: Math.ceil(p.heightCm),
    })),
    invoices: [
      {
        ewaybill: digits(request.eWayBillNumber),
        // Same convention as SpeedoPost: our shipment number stands as the
        // invoice reference, the declared value as its amount.
        inv_num: request.displayReference,
        inv_amt: declared,
        inv_qr_code: "",
      },
    ],
    // Owner's risk. MUST match what the quote was priced with (rateShape.ts):
    // carrier's risk is a percentage of the invoice value and would bill more
    // than the customer paid for.
    rov_insurance: "False",
    // Delhivery collects from the warehouse; the alternative is self-drop.
    fm_pickup: "True",
    // Ignored by Delipack ("every shipment is prepaid, billed to our
    // account"); sent so a retail-type account's validator is satisfied.
    freight_mode: "fop",
  };
}

// --- READING REPLIES ---------------------------------------------------------------

type Json = unknown;

/**
 * The first scalar value under any of `keys`, searched breadth-first a few
 * levels into objects and arrays. Order of `keys` is preference order at each
 * level.
 */
export function findValue(root: Json, keys: readonly string[], maxDepth = 5): string | null {
  let level: Json[] = [root];
  for (let depth = 0; depth <= maxDepth && level.length; depth++) {
    const next: Json[] = [];
    for (const key of keys) {
      for (const node of level) {
        if (node && typeof node === "object" && !Array.isArray(node)) {
          const v = (node as Record<string, Json>)[key];
          if (typeof v === "string" && v.trim()) return v.trim();
          if (typeof v === "number" && Number.isFinite(v)) return String(v);
        }
      }
    }
    for (const node of level) {
      if (Array.isArray(node)) next.push(...node);
      else if (node && typeof node === "object") next.push(...Object.values(node as Record<string, Json>));
    }
    level = next;
  }
  return null;
}

/** Every https URL anywhere in a reply, in document order, deduplicated. */
export function findUrls(root: Json, maxDepth = 6): string[] {
  const out: string[] = [];
  const walk = (node: Json, depth: number) => {
    if (depth > maxDepth || node == null) return;
    if (typeof node === "string") {
      const s = node.trim();
      if (/^https:\/\//i.test(s) && !out.includes(s)) out.push(s);
      return;
    }
    if (Array.isArray(node)) node.forEach((n) => walk(n, depth + 1));
    else if (typeof node === "object") Object.values(node as Record<string, Json>).forEach((n) => walk(n, depth + 1));
  };
  walk(root, 0);
  return out;
}

const JOB_KEYS = ["job_id", "jobId", "jobid"] as const;
const LRN_KEYS = ["lrnum", "lrn", "lr_number", "lrNumber", "lr_no", "lr"] as const;
const STATUS_KEYS = ["status", "job_status", "state"] as const;
const ERROR_KEYS = ["error", "errors", "error_message", "failure_reason", "reason", "remarks", "message"] as const;

/**
 * The job id a manifest answered with. Delhivery's docs call it
 * "job_id/request_id received during manifestation", so the envelope's own
 * request_id is the fallback when no job_id is present.
 */
export function readManifestJobId(envelope: DelipackEnvelope<unknown> | null): string | null {
  if (!envelope) return null;
  if (typeof envelope.data === "string" && envelope.data.trim()) return envelope.data.trim();
  return findValue(envelope.data, JOB_KEYS) ?? findValue(envelope, JOB_KEYS) ?? envelope.request_id ?? null;
}

export type ManifestJobState =
  | { state: "done"; lrn: string; waybills: string[] }
  | { state: "failed"; reason: string }
  | { state: "pending"; status: string | null };

/** What GET /manifest?job_id= says about the job. */
export function readManifestStatus(data: Json): ManifestJobState {
  const lrn = findValue(data, LRN_KEYS);
  if (lrn && /^[A-Za-z0-9-]{4,}$/.test(lrn)) {
    return { state: "done", lrn, waybills: readWaybills(data) };
  }

  const status = findValue(data, STATUS_KEYS);
  if (status && /fail|error|reject|invalid/i.test(status)) {
    const reason = findValue(data, ERROR_KEYS.filter((k) => k !== "message")) ?? findValue(data, ["message"]);
    return { state: "failed", reason: reason ?? status };
  }
  // Some failures carry an error and no status at all.
  const error = findValue(data, ["error", "errors", "error_message", "failure_reason"]);
  if (error && !(status && /complete|success|done/i.test(status))) {
    return { state: "failed", reason: error };
  }
  return { state: "pending", status };
}

/** Waybill numbers on an LR: `wbns` / `waybills` as strings or objects. */
export function readWaybills(data: Json): string[] {
  const out: string[] = [];
  const add = (v: Json) => {
    if (typeof v === "string" && v.trim() && !out.includes(v.trim())) out.push(v.trim());
    else if (typeof v === "number") add(String(v));
    else if (v && typeof v === "object" && !Array.isArray(v)) {
      const o = v as Record<string, Json>;
      add(o.wbn ?? o.waybill ?? o.awb ?? o.master_waybill);
    }
  };
  const visit = (node: Json, depth: number) => {
    if (depth > 4 || !node || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach((n) => visit(n, depth + 1));
    for (const [k, v] of Object.entries(node as Record<string, Json>)) {
      if (/^(wbns|waybills|master_waybill|master_wbn|mwn)$/i.test(k)) {
        if (Array.isArray(v)) v.forEach(add);
        else add(v);
      } else {
        visit(v, depth + 1);
      }
    }
  };
  visit(data, 0);
  return out;
}

/**
 * The master waybill on an LR-track reply. An entry flagged master wins;
 * otherwise the first listed, which is how Delhivery orders them.
 */
export function readMasterWaybill(data: Json): string | null {
  const flagged = findValue(data, ["master_waybill", "master_wbn", "mwn"]);
  if (flagged) return flagged;
  const wbns = (data as Record<string, Json>)?.wbns;
  if (Array.isArray(wbns)) {
    for (const w of wbns) {
      if (w && typeof w === "object" && (w as Record<string, Json>).master === true) {
        const o = w as Record<string, Json>;
        const v = o.wbn ?? o.waybill;
        if (typeof v === "string" || typeof v === "number") return String(v);
      }
    }
  }
  return readWaybills(data)[0] ?? null;
}

// --- PICKUP -------------------------------------------------------------------------

const IST_OFFSET_MS = 330 * 60 * 1000;
/** After this IST hour a same-day pickup is unlikely to be honoured. */
const SAME_DAY_CUTOFF_HOUR = 14;
const FIRST_SLOT_HOUR = 10;
const LAST_SLOT_HOUR = 17;

export interface PickupSlot {
  /** YYYY-MM-DD, IST */
  date: string;
  /** HH:MM:SS, IST */
  time: string;
}

/**
 * The next sensible collection slot, in IST: later today if there is time,
 * otherwise 10:00 the next working day. Sunday rolls to Monday. Delhivery
 * moves a pickup to its own next slot anyway; this only avoids asking for one
 * in the past.
 */
export function delipackPickupSlot(now: Date): PickupSlot {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  let day = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()));
  let hour = ist.getUTCHours() + 1 + (ist.getUTCMinutes() > 0 ? 1 : 0);

  if (ist.getUTCHours() >= SAME_DAY_CUTOFF_HOUR || hour > LAST_SLOT_HOUR) {
    day = new Date(day.getTime() + 86_400_000);
    hour = FIRST_SLOT_HOUR;
  }
  hour = Math.max(FIRST_SLOT_HOUR, hour);
  if (day.getUTCDay() === 0) {
    day = new Date(day.getTime() + 86_400_000);
    hour = FIRST_SLOT_HOUR;
  }

  return {
    date: day.toISOString().slice(0, 10),
    time: `${String(hour).padStart(2, "0")}:00:00`,
  };
}

export function buildPickupBody(
  request: CanonicalBookingRequest,
  warehouseName: string,
  slot: PickupSlot,
): DelipackPickupBody {
  const boxes = request.parcels.reduce((n, p) => n + Math.max(1, Math.trunc(p.quantity) || 1), 0);
  return {
    client_warehouse: warehouseName,
    pickup_date: slot.date,
    start_time: slot.time,
    expected_package_count: Math.max(1, boxes),
  };
}
