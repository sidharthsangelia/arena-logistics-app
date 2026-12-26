import "server-only";

import { parseRetryAfter, truncateBody } from "@/lib/rate-adapters/core/errors";
import {
  delipackAccountByKey,
  delipackBaseUrl,
  type DelipackAccount,
} from "./accounts";
import { describeEnvelopeError } from "./bookingShape";
import type {
  DelhiveryShipmentData,
  DelipackAppointmentBody,
  DelipackEnvelope,
  DelipackFreightEstimateBody,
  DelipackFreightEstimateData,
  DelipackLoginData,
  DelipackManifestFields,
  DelipackPickupBody,
  DelipackPincodeData,
  DelipackTatData,
  DelipackWarehouseBody,
} from "./types";

/**
 * lib/delipack/client.ts
 * -----------------------------------------------------------------------------
 * Client for Delipack's Delhivery-compatible B2B (LTL) API. One function per
 * endpoint, every one scoped to an ACCOUNT, because Arena holds two and a
 * booking must stay on the account that quoted it (./accountKeys.ts).
 *
 * ── AUTH ────────────────────────────────────────────────────────────────────
 * POST /ums/login with a username and password returns a JWT valid 24 hours;
 * several may be live at once. We cache one per account per server instance
 * and refresh it an hour early. A 401 on a cached token drops it and logs in
 * once more, because a token can be revoked before its time.
 *
 * FIVE WRONG PASSWORDS LOCK THE USERNAME FOR 10 MINUTES. So a login that is
 * refused is remembered for that long and not retried: a busy rate card that
 * re-sent a bad password on every quote would keep the account locked
 * indefinitely, and the account is also what books.
 *
 * ── SAFETY ──────────────────────────────────────────────────────────────────
 *   - The token goes in the Authorization header only, never in a log.
 *   - Redirects are refused, so the token cannot follow one to another host.
 *   - URLs the API hands back (label PDFs) are fetched WITHOUT the token.
 *   - Every call has a timeout.
 */

/** A read; their slowest documented p99 is about 1.6 s. */
const READ_TIMEOUT_MS = 20_000;
/** Manifest and pickup requests ask the carrier while we wait. */
// Inside the 60 s Inngest route budget, with room for login and the manifest wait.
const WRITE_TIMEOUT_MS = 25_000;
/** Refresh this long before the 24 h expiry. */
const TOKEN_TTL_MS = 23 * 60 * 60 * 1000;
/** How long a refused login is remembered: their lockout window. */
const LOGIN_REFUSED_COOLDOWN_MS = 10 * 60 * 1000;

export class DelipackApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    /**
     * True when Delipack answered with their error envelope: they considered
     * the request and refused it. False for a network failure, a timeout or a
     * body we could not read, where the outcome is unknown.
     */
    readonly vendorRefused = false,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "DelipackApiError";
  }
}

// --- TOKEN CACHE ----------------------------------------------------------------

interface TokenState {
  jwt?: string;
  expiresAt?: number;
  refusedUntil?: number;
  refusedMessage?: string;
  inflight?: Promise<string>;
}

const globalForDelipack = globalThis as unknown as {
  __arenaDelipackTokens?: Map<string, TokenState>;
};
const tokens: Map<string, TokenState> =
  globalForDelipack.__arenaDelipackTokens ?? new Map();
globalForDelipack.__arenaDelipackTokens = tokens;

function baseOrThrow(): string {
  const base = delipackBaseUrl();
  if (!base) throw new DelipackApiError("DELIPACK_API_URL must be an https:// URL.");
  return base;
}

async function login(account: DelipackAccount): Promise<string> {
  const res = await fetch(`${baseOrThrow()}/ums/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ username: account.username, password: account.password }),
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(READ_TIMEOUT_MS),
  });

  const raw = await res.text();
  const body = parseJson<DelipackEnvelope<DelipackLoginData>>(raw);
  const jwt = body?.data?.jwt;

  if (res.ok && typeof jwt === "string" && jwt) return jwt;

  const reason = body ? describeEnvelopeError(body) : truncateBody(raw, 200);
  const err = new DelipackApiError(
    `Delipack login for the ${account.adminLabel} failed (${res.status}): ${reason || res.statusText}`,
    res.status,
    Boolean(body),
  );

  // A refused password, not an outage: stop asking until the lockout window
  // has passed. 5xx and 429 are not remembered.
  if (res.status >= 400 && res.status < 500 && res.status !== 429) {
    const state = tokens.get(account.key) ?? {};
    state.refusedUntil = Date.now() + LOGIN_REFUSED_COOLDOWN_MS;
    state.refusedMessage = err.message;
    tokens.set(account.key, state);
  }
  throw err;
}

async function tokenFor(account: DelipackAccount): Promise<string> {
  const state = tokens.get(account.key) ?? {};
  tokens.set(account.key, state);

  const now = Date.now();
  if (state.jwt && state.expiresAt && state.expiresAt > now) return state.jwt;

  if (state.refusedUntil && state.refusedUntil > now) {
    throw new DelipackApiError(
      `${state.refusedMessage ?? "Delipack refused the login."} Not retrying until ${new Date(
        state.refusedUntil,
      ).toISOString()}, so the username is not locked out. Fix DELIPACK_PASSWORD and restart.`,
      401,
      true,
    );
  }

  // One login per account at a time, however many quotes are in flight.
  if (!state.inflight) {
    state.inflight = login(account)
      .then((jwt) => {
        state.jwt = jwt;
        state.expiresAt = Date.now() + TOKEN_TTL_MS;
        state.refusedUntil = undefined;
        return jwt;
      })
      .finally(() => {
        state.inflight = undefined;
      });
  }
  return state.inflight;
}

function dropToken(account: DelipackAccount) {
  const state = tokens.get(account.key);
  if (state) {
    state.jwt = undefined;
    state.expiresAt = undefined;
  }
}

// --- REQUEST ----------------------------------------------------------------------

interface RequestOptions {
  query?: Record<string, string | number | boolean | undefined>;
  json?: unknown;
  form?: FormData;
  timeoutMs?: number;
}

interface RawResponse {
  status: number;
  contentType: string;
  bytes: Uint8Array;
  text: string;
  headers: Headers;
}

function buildUrl(path: string, query?: RequestOptions["query"]): string {
  const url = new URL(`${baseOrThrow()}${path}`);
  for (const [k, v] of Object.entries(query ?? {})) {
    if (v !== undefined) url.searchParams.set(k, String(v));
  }
  return url.toString();
}

async function send(
  account: DelipackAccount,
  method: string,
  path: string,
  opts: RequestOptions,
  retried = false,
): Promise<RawResponse> {
  const jwt = await tokenFor(account);
  const headers: Record<string, string> = {
    Authorization: `Bearer ${jwt}`,
    Accept: "application/json",
  };
  let body: BodyInit | undefined;
  if (opts.form) {
    body = opts.form; // fetch sets the multipart boundary itself
  } else if (opts.json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.json);
  }

  const res = await fetch(buildUrl(path, opts.query), {
    method,
    headers,
    body,
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(opts.timeoutMs ?? READ_TIMEOUT_MS),
  });

  // A token revoked before its time. Once, and never for a write whose first
  // attempt may have landed: a 401 is answered before anything is done.
  if (res.status === 401 && !retried) {
    dropToken(account);
    return send(account, method, path, opts, true);
  }

  const bytes = new Uint8Array(await res.arrayBuffer());
  return {
    status: res.status,
    contentType: res.headers.get("content-type") ?? "",
    bytes,
    text: new TextDecoder().decode(bytes),
    headers: res.headers,
  };
}

/** A JSON call. Returns `data` from the envelope; throws on anything else. */
async function request<T>(
  account: DelipackAccount,
  method: string,
  path: string,
  label: string,
  opts: RequestOptions = {},
): Promise<T> {
  const res = await send(account, method, path, opts);
  const body = parseJson<DelipackEnvelope<T>>(res.text);

  const ok = res.status >= 200 && res.status < 300 && body?.success !== false;
  if (!ok) {
    throw new DelipackApiError(
      `Delipack ${label} returned ${res.status}: ${
        body ? describeEnvelopeError(body) : truncateBody(res.text, 300)
      }`,
      res.status,
      Boolean(body),
      parseRetryAfter(res.headers.get("retry-after")),
    );
  }
  if (!body) {
    throw new DelipackApiError(
      `Delipack ${label} returned an unreadable body: ${truncateBody(res.text, 300)}`,
      res.status,
    );
  }
  // Delhivery's package tracking is not enveloped; callers that expect that
  // read the whole body.
  return (body.data !== undefined ? body.data : body) as T;
}

function parseJson<T>(raw: string): T | null {
  try {
    const value = JSON.parse(raw) as unknown;
    return value && typeof value === "object" ? (value as T) : null;
  } catch {
    return null;
  }
}

function accountOrThrow(key: string): DelipackAccount {
  const account = delipackAccountByKey(key);
  if (!account) {
    throw new DelipackApiError(
      `Delipack account "${key}" is not configured on this server.`,
      undefined,
      true,
    );
  }
  return account;
}

// --- AUTH -------------------------------------------------------------------------

/** GET /ums/logout. Ends the cached session; used when rotating a password. */
export async function logout(accountKey: string): Promise<void> {
  const account = accountOrThrow(accountKey);
  try {
    await request(account, "GET", "/ums/logout", "logout");
  } finally {
    dropToken(account);
  }
}

// --- REFERENCE ---------------------------------------------------------------------

export function pincodeService(accountKey: string, pincode: string, weightG?: number) {
  return request<DelipackPincodeData>(
    accountOrThrow(accountKey),
    "GET",
    `/pincode-service/${encodeURIComponent(pincode)}`,
    "pincode serviceability",
    { query: { weight: weightG } },
  );
}

export function tatEstimate(accountKey: string, originPin: string, destinationPin: string) {
  return request<DelipackTatData>(accountOrThrow(accountKey), "GET", "/tat/estimate", "TAT", {
    query: { origin_pin: originPin, destination_pin: destinationPin },
  });
}

export function freightEstimate(accountKey: string, body: DelipackFreightEstimateBody) {
  return request<DelipackFreightEstimateData>(
    accountOrThrow(accountKey),
    "POST",
    "/freight/estimate",
    "freight estimate",
    { json: body },
  );
}

/** GET /lrn/freight-breakup. The ACTUAL charges of booked LRs (max 25). */
export function freightBreakup(accountKey: string, lrns: string[]) {
  return request<unknown>(accountOrThrow(accountKey), "GET", "/lrn/freight-breakup", "freight breakup", {
    query: { lrns: lrns.slice(0, 25).join(",") },
  });
}

// --- WAREHOUSES ----------------------------------------------------------------------

export function createWarehouse(accountKey: string, body: DelipackWarehouseBody) {
  return request<unknown>(
    accountOrThrow(accountKey),
    "POST",
    "/client-warehouse/create/",
    "warehouse create",
    { json: body, timeoutMs: WRITE_TIMEOUT_MS },
  );
}

/** PATCH /client-warehouse/update/. Keyed on the warehouse name. */
export function updateWarehouse(
  accountKey: string,
  body: { cl_warehouse_name: string } & Partial<Omit<DelipackWarehouseBody, "name">>,
) {
  return request<unknown>(
    accountOrThrow(accountKey),
    "PATCH",
    "/client-warehouse/update/",
    "warehouse update",
    { json: body, timeoutMs: WRITE_TIMEOUT_MS },
  );
}

// --- LRs -------------------------------------------------------------------------------

/** The manifest's object fields as multipart parts, JSON-encoded where Delhivery expects it. */
function manifestForm(fields: DelipackManifestFields, attachments: DelipackManifestAttachment[]): FormData {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined || value === null) continue;
    form.append(key, typeof value === "object" ? JSON.stringify(value) : String(value));
  }
  // Delipack, 2026-11-18: "doc_file: the invoice PDF or image, as a file part.
  // For several files, repeat it as doc_file[]. doc_data: a list describing
  // each file in the same order." The two are sent together or not at all.
  if (attachments.length) {
    const key = attachments.length === 1 ? "doc_file" : "doc_file[]";
    for (const a of attachments) {
      form.append(key, new Blob([new Uint8Array(a.bytes)], { type: a.mimeType }), a.fileName);
    }
    form.append("doc_data", JSON.stringify(attachments.map((a) => a.docData)));
  }
  return form;
}

/** A file sent with the manifest, and the doc_data entry that describes it. */
export interface DelipackManifestAttachment {
  bytes: Uint8Array;
  fileName: string;
  mimeType: string;
  docData: { doc_type: string; doc_meta: Record<string, unknown> };
}

/**
 * POST /manifest. Asynchronous: answers with a job id, valid 24 hours.
 *
 * Returns the WHOLE envelope, because Delhivery calls the handle
 * "job_id/request_id" and it may be the envelope's own request_id.
 */
export async function createManifest(
  accountKey: string,
  fields: DelipackManifestFields,
  attachments: DelipackManifestAttachment[] = [],
): Promise<DelipackEnvelope<unknown>> {
  const res = await send(accountOrThrow(accountKey), "POST", "/manifest", {
    form: manifestForm(fields, attachments),
    timeoutMs: WRITE_TIMEOUT_MS,
  });
  const body = parseJson<DelipackEnvelope<unknown>>(res.text);
  if (res.status < 200 || res.status >= 300 || body?.success === false) {
    throw new DelipackApiError(
      `Delipack manifest returned ${res.status}: ${
        body ? describeEnvelopeError(body) : truncateBody(res.text, 300)
      }`,
      res.status,
      Boolean(body),
    );
  }
  if (!body) {
    throw new DelipackApiError(
      `Delipack manifest returned an unreadable body: ${truncateBody(res.text, 300)}`,
      res.status,
    );
  }
  return body;
}

/** GET /manifest?job_id=. Where the LR number appears once the job is done. */
export function manifestStatus(accountKey: string, jobId: string) {
  return request<unknown>(accountOrThrow(accountKey), "GET", "/manifest", "manifest status", {
    query: { job_id: jobId },
  });
}

/** PUT /lrn/update/{lrn}. Multipart; asynchronous like the manifest. */
export function updateLr(accountKey: string, lrn: string, fields: Record<string, unknown>) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined || value === null) continue;
    form.append(key, typeof value === "object" ? JSON.stringify(value) : String(value));
  }
  return request<unknown>(
    accountOrThrow(accountKey),
    "PUT",
    `/lrn/update/${encodeURIComponent(lrn)}`,
    "LR update",
    { form, timeoutMs: WRITE_TIMEOUT_MS },
  );
}

export function updateLrStatus(accountKey: string, jobId: string) {
  return request<unknown>(accountOrThrow(accountKey), "GET", "/lrn/update/status", "LR update status", {
    query: { job_id: jobId },
  });
}

/** DELETE /lrn/cancel/{lrn}. Allowed until the LR is picked up. */
export function cancelLr(accountKey: string, lrn: string) {
  return request<unknown>(
    accountOrThrow(accountKey),
    "DELETE",
    `/lrn/cancel/${encodeURIComponent(lrn)}`,
    "LR cancel",
    { timeoutMs: WRITE_TIMEOUT_MS },
  );
}

/** GET /lrn/track. The LR's LATEST status only, plus its waybills. */
export function trackLr(accountKey: string, lrn: string, allWaybills = true) {
  return request<unknown>(accountOrThrow(accountKey), "GET", "/lrn/track", "LR track", {
    query: { lrnum: lrn, all_wbns: allWaybills ? "true" : undefined },
  });
}

export function bookAppointment(accountKey: string, body: DelipackAppointmentBody) {
  return request<unknown>(accountOrThrow(accountKey), "POST", "/v2/appointments/lm", "appointment", {
    json: body,
    timeoutMs: WRITE_TIMEOUT_MS,
  });
}

/** Delhivery's full scan history by master waybill, unenveloped. */
export function packageTracking(accountKey: string, waybills: string[]) {
  return request<DelhiveryShipmentData>(
    accountOrThrow(accountKey),
    "GET",
    "/api/v1/packages/json",
    "package tracking",
    { query: { waybill: waybills.slice(0, 50).join(",") } },
  );
}

// --- PICKUPS ---------------------------------------------------------------------------

export function createPickupRequest(accountKey: string, body: DelipackPickupBody) {
  return request<unknown>(accountOrThrow(accountKey), "POST", "/pickup_requests/", "pickup request", {
    json: body,
    timeoutMs: WRITE_TIMEOUT_MS,
  });
}

export function cancelPickupRequest(accountKey: string, pickupId: string) {
  return request<unknown>(
    accountOrThrow(accountKey),
    "DELETE",
    `/pickup_requests/${encodeURIComponent(pickupId)}`,
    "pickup cancel",
    { timeoutMs: WRITE_TIMEOUT_MS },
  );
}

// --- DOCUMENTS ---------------------------------------------------------------------------

export type DelipackLabelSize = "sm" | "md" | "a4" | "std";

/** GET /label/get_urls/{size}/{lrn}. URLs of the box labels. */
export function labelUrls(accountKey: string, lrn: string, size: DelipackLabelSize = "std") {
  return request<unknown>(
    accountOrThrow(accountKey),
    "GET",
    `/label/get_urls/${size}/${encodeURIComponent(lrn)}`,
    "label",
  );
}

/** GET a document that may come back as bytes or as a JSON pointer to them. */
async function fetchDocument(
  accountKey: string,
  path: string,
  label: string,
  query?: RequestOptions["query"],
): Promise<RawResponse> {
  const res = await send(accountOrThrow(accountKey), "GET", path, { query, timeoutMs: WRITE_TIMEOUT_MS });
  if (res.status < 200 || res.status >= 300) {
    const body = parseJson<DelipackEnvelope<unknown>>(res.text);
    throw new DelipackApiError(
      `Delipack ${label} returned ${res.status}: ${
        body ? describeEnvelopeError(body) : truncateBody(res.text, 300)
      }`,
      res.status,
      Boolean(body),
    );
  }
  return res;
}

/** GET /lr_copy/print/{lrn}. The LR copy PDF (or a JSON pointer to it). */
export function lrCopy(accountKey: string, lrn: string, copyTypes?: string[]) {
  return fetchDocument(accountKey, `/lr_copy/print/${encodeURIComponent(lrn)}`, "LR copy", {
    lr_copy_type: copyTypes?.length ? copyTypes.join(",") : undefined,
  });
}

/** GET /document/download. e.g. doc_type=LM_POD for the proof of delivery. */
export function downloadDocument(accountKey: string, lrn: string, docType: string) {
  return fetchDocument(accountKey, "/document/download", "document download", {
    lrn,
    doc_type: docType,
    auto_download: "true",
    version: "latest",
  });
}

/** POST /generate/{shipping_label|lr_copy}. Bulk, asynchronous. */
export function generateDocuments(
  accountKey: string,
  docType: "shipping_label" | "lr_copy",
  body: { lrns: string[]; size?: DelipackLabelSize; lr_copy_type?: string[] },
) {
  return request<unknown>(accountOrThrow(accountKey), "POST", `/generate/${docType}`, "document generate", {
    json: body,
    timeoutMs: WRITE_TIMEOUT_MS,
  });
}

export function generateDocumentsStatus(
  accountKey: string,
  docType: "shipping_label" | "lr_copy",
  jobId: string,
) {
  return request<unknown>(
    accountOrThrow(accountKey),
    "GET",
    `/generate/${docType}/status/${encodeURIComponent(jobId)}`,
    "document generate status",
  );
}

/**
 * Download a file the API pointed at (a label or document URL). Sent WITHOUT
 * our token unless the URL is on the API's own host, where it is required.
 */
export async function downloadUrl(
  accountKey: string,
  url: string,
): Promise<{ bytes: Uint8Array; contentType: string }> {
  const target = new URL(url);
  if (target.protocol !== "https:") {
    throw new DelipackApiError(`Delipack pointed at a non-HTTPS file: ${target.origin}`);
  }

  const base = new URL(baseOrThrow());
  const headers: Record<string, string> = {};
  if (target.origin === base.origin) {
    headers.Authorization = `Bearer ${await tokenFor(accountOrThrow(accountKey))}`;
  }

  const res = await fetch(target, {
    headers,
    redirect: target.origin === base.origin ? "error" : "follow",
    cache: "no-store",
    signal: AbortSignal.timeout(WRITE_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new DelipackApiError(`Delipack file download answered ${res.status} ${res.statusText}.`, res.status);
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length === 0) throw new DelipackApiError("Delipack file download was empty.");
  return { bytes, contentType: res.headers.get("content-type")?.split(";")[0].trim() || "application/pdf" };
}
