/**
 * DELIPACK BOOKING ADAPTER
 * -----------------------------------------------------------------------------
 * Books a domestic LTL consignment on Delipack's Delhivery B2B account through
 * their Delhivery-compatible API (hub.delipackexpress.co.in/api/ltl).
 *
 * ── HOW DELHIVERY B2B MAPS ONTO OUR STEPS ───────────────────────────────────
 *   ensurePickupPoint → POST /client-warehouse/create/. The warehouse NAME is
 *                       the key every later call uses, so it is the pickup
 *                       point id. Derived from the address (bookingShape.ts),
 *                       so an "already exists" refusal means "reuse it".
 *   createOrder       → POST /manifest. Asynchronous: it answers with a job id.
 *                       We then poll GET /manifest?job_id= for up to
 *                       MANIFEST_BUDGET_MS. If the LR number arrives, it IS the
 *                       vendorOrderId. If not, the job id is persisted as
 *                       "job:<id>" and the next step finishes the job.
 *   assignCarrier     → No booking call: the carrier is Delhivery by
 *                       construction. Resolves "job:<id>" to the LR number if
 *                       needed. The LR number is the AWB we store, because it
 *                       is what Delhivery's track, label, cancel and document
 *                       APIs all take.
 *   fetchLabel        → GET /label/get_urls/std/{lrn}, then the PDF itself.
 *   schedulePickup    → POST /pickup_requests/. One pickup per warehouse per
 *                       day at Delhivery, so "already booked" is success.
 *   cancelOrder       → DELETE /lrn/cancel/{lrn}. Allowed until pickup.
 *
 * ── THE ACCOUNT ─────────────────────────────────────────────────────────────
 * Arena holds two Delipack accounts. The quote's `courierId` is the account key
 * that priced it (lib/delipack/accountKeys.ts) and the LR is created on that
 * account. Every later call needs the same account, so it is carried in the
 * ids we persist: the warehouse id and order id are prefixed "<account>|".
 *
 * ── THE ONE FAILURE THAT COSTS A SECOND CONSIGNMENT ─────────────────────────
 * Delhivery's LTL API has no lookup by our order id, so a manifest whose reply
 * we never read cannot be checked. createOrder therefore refuses to be retried
 * on an UNKNOWN outcome (timeout, reset, 5xx, unreadable body), exactly as the
 * SpeedoPost adapter does. Only a parsed refusal, which created nothing, fails
 * cleanly. Ops check the Delipack panel before re-driving.
 *
 * ── UNCONFIRMED ─────────────────────────────────────────────────────────────
 * Delhivery publishes no success bodies for manifest, manifest status, label
 * and pickup. Each is read defensively and logged in full, and a reply we
 * cannot find an LR number in fails loudly and permanently.
 */

import "server-only";

import {
  DelipackApiError,
  cancelLr,
  createManifest,
  createPickupRequest,
  createWarehouse,
  downloadUrl,
  type DelipackManifestAttachment,
  labelUrls,
  manifestStatus,
} from "@/lib/delipack/client";
import { delipackAccountByKey, delipackConfigurationGap } from "@/lib/delipack/accounts";
import {
  delipackAccountLabel,
  delipackAccountRequiresInvoiceCopy,
  isDelipackAccountKey,
} from "@/lib/delipack/accountKeys";
import {
  DelipackBookingDataError,
  buildManifestFields,
  buildPickupBody,
  buildWarehouseBody,
  delipackPickupSlot,
  delipackWarehouseName,
  findUrls,
  isAlreadyExistsMessage,
  isPickupAlreadyBookedMessage,
  joinAccountRef,
  readManifestJobId,
  readManifestStatus,
  splitAccountRef,
} from "@/lib/delipack/bookingShape";

import { BaseBookingAdapter, BookingAdapterError } from "../../core/base.booking.adapter";
import type {
  AssignedCarrier,
  CanonicalBookingRequest,
  CreateOrderResult,
  LabelFile,
  PickupPointResult,
  SchedulePickupInput,
} from "../../core/types";

const VENDOR_ID = "delipack";
const CARRIER_NAME = "Delhivery";
/**
 * No new manifest status read starts after this much of createOrder has gone
 * (login and manifest included). A read can take its own 20 s timeout, so the
 * worst case is about 50 s, inside the 60 s Inngest route.
 */
const MANIFEST_BUDGET_MS = 30_000;
const JOB_PREFIX = "job:";
/**
 * Delipack, 2026-11-18: "After registering, wait a minute before the first
 * booking from that location." Booking sooner is refused with
 * "warehouse<...> has not been configured". A little over the minute.
 */
const PICKUP_POINT_SETTLE_SECONDS = 75;
/** Reading the customer's stored invoice back, before the manifest goes out. */
const INVOICE_FETCH_TIMEOUT_MS = 10_000;
/** Delhivery's console caps an upload well above this; a bigger file is a mistake. */
const INVOICE_MAX_BYTES = 10 * 1024 * 1024;

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

export class DelipackBookingAdapter extends BaseBookingAdapter {
  readonly vendorId = VENDOR_ID;
  readonly vendorName = "Delipack";

  isConfigured(): boolean {
    return delipackConfigurationGap() === null;
  }

  configurationGap(): string | null {
    return delipackConfigurationGap();
  }

  // -- Account -------------------------------------------------------------------

  /** The account that quoted this booking. Never substituted. */
  private accountFor(request: CanonicalBookingRequest): string {
    const key = request.service.courierId?.trim();
    if (!key || !isDelipackAccountKey(key)) {
      throw new BookingAdapterError(
        VENDOR_ID,
        `This booking does not say which Delipack account quoted it (got "${key ?? ""}"), so it cannot be placed without risking a different price. Re-quote it or place it by hand.`,
        { retriable: false },
      );
    }
    if (!delipackAccountByKey(key)) {
      throw new BookingAdapterError(
        VENDOR_ID,
        `The Delipack account "${key}" that quoted this booking is not configured on this server. Set its DELIPACK_USERNAME / DELIPACK_PASSWORD pair.`,
        { retriable: false },
      );
    }
    return key;
  }

  /** The account for a persisted id; legacy bare ids fall back to the quote. */
  private accountForRef(ref: string, fallback?: CanonicalBookingRequest): { accountKey: string; value: string } {
    const { accountKey, value } = splitAccountRef(ref);
    if (accountKey) return { accountKey, value };
    if (fallback) return { accountKey: this.accountFor(fallback), value };
    throw new BookingAdapterError(
      VENDOR_ID,
      `Cannot tell which Delipack account "${ref}" belongs to. Act on it in the Delipack panel.`,
      { retriable: false },
    );
  }

  // -- Pickup point ----------------------------------------------------------------

  async ensurePickupPoint(request: CanonicalBookingRequest): Promise<PickupPointResult> {
    const accountKey = this.accountFor(request);

    let body;
    try {
      body = buildWarehouseBody(request);
    } catch (err) {
      throw this.dataError(err);
    }

    let registeredNow = false;
    try {
      const created = await createWarehouse(accountKey, body);
      console.info(`[delipack] warehouse create for ${request.displayReference}:`, JSON.stringify(created));
      registeredNow = true;
    } catch (err) {
      // Same name ⇒ same address (the name is derived from it), so reuse it.
      // Delipack: "already exists" means you can book from it.
      if (!(err instanceof DelipackApiError && err.vendorRefused && isAlreadyExistsMessage(err.message))) {
        throw this.toBookingError(err);
      }
    }
    return {
      pickupPointId: joinAccountRef(accountKey, body.name),
      settleSeconds: registeredNow ? PICKUP_POINT_SETTLE_SECONDS : undefined,
    };
  }

  // -- Order -----------------------------------------------------------------------

  async createOrder(
    request: CanonicalBookingRequest,
    pickupPointId: string | null,
  ): Promise<CreateOrderResult> {
    // The manifest wait is measured from here, not from the manifest reply, so
    // login + manifest + wait together stay inside the 60 s Inngest route.
    // Running past it gets the step killed and retried with no answer.
    const startedAt = Date.now();
    const accountKey = this.accountFor(request);
    const warehouseName =
      splitAccountRef(pickupPointId).value || delipackWarehouseName(request);

    let fields;
    try {
      fields = buildManifestFields(request, warehouseName);
    } catch (err) {
      throw this.dataError(err);
    }

    // Fetched before the manifest goes out, so a missing or unreadable file
    // fails with nothing sent to Delhivery.
    const attachments = await this.invoiceAttachments(request, accountKey);

    let envelope;
    try {
      envelope = await createManifest(accountKey, fields, attachments);
    } catch (err) {
      throw this.toCreateOrderError(err);
    }
    console.info(`[delipack] manifest response for ${request.displayReference}:`, JSON.stringify(envelope));

    const jobId = readManifestJobId(envelope);
    if (!jobId) {
      throw new BookingAdapterError(
        VENDOR_ID,
        `Delipack accepted the manifest for ${request.displayReference} but returned no job id we could read. ` +
          `The LR may exist: find it in the Delipack panel and record it by hand. Do not re-drive this booking. ` +
          `Response was: ${JSON.stringify(envelope).slice(0, 400)}`,
        { retriable: false, outcomeUnknown: true },
      );
    }

    // Usually the job finishes in seconds. Waiting here saves a step and
    // means the LR number, not a 24-hour job id, is what gets persisted.
    const deadline = startedAt + MANIFEST_BUDGET_MS;
    for (let delay = 1500; Date.now() + delay < deadline; delay = Math.min(delay * 1.5, 5000)) {
      await sleep(delay);
      try {
        const state = readManifestStatus(await manifestStatus(accountKey, jobId));
        if (state.state === "done") return { vendorOrderId: joinAccountRef(accountKey, state.lrn) };
        if (state.state === "failed") {
          throw new BookingAdapterError(
            VENDOR_ID,
            `Delhivery rejected the manifest for ${request.displayReference}: ${state.reason}. Nothing was booked.`,
            { retriable: false },
          );
        }
      } catch (err) {
        if (err instanceof BookingAdapterError) throw err;
        // A status read failing is not the manifest failing; hand the job on.
        break;
      }
    }

    return { vendorOrderId: joinAccountRef(accountKey, `${JOB_PREFIX}${jobId}`) };
  }

  // -- Waybill -----------------------------------------------------------------------

  async assignCarrier(input: { vendorOrderId: string; courierId?: string | null }): Promise<AssignedCarrier> {
    const lrn = await this.resolveLrn(input.vendorOrderId);
    return { awbNumber: lrn, courierName: CARRIER_NAME, trackingUrl: null };
  }

  /** The LR number for a persisted order id, finishing a pending manifest job. */
  private async resolveLrn(vendorOrderId: string): Promise<string> {
    const { accountKey, value } = this.accountForRef(vendorOrderId);
    if (!value.startsWith(JOB_PREFIX)) {
      if (!value) {
        throw new BookingAdapterError(VENDOR_ID, "No Delipack LR is on file for this shipment.", { retriable: false });
      }
      return value;
    }

    const jobId = value.slice(JOB_PREFIX.length);
    let data;
    try {
      data = await manifestStatus(accountKey, jobId);
    } catch (err) {
      if (err instanceof DelipackApiError && err.status === 404) {
        throw new BookingAdapterError(
          VENDOR_ID,
          `Delipack no longer knows manifest job ${jobId} (job ids expire after 24 hours). Find the LR in the Delipack panel and record it by hand.`,
          { retriable: false },
        );
      }
      throw this.toBookingError(err);
    }
    console.info(`[delipack] manifest status for job ${jobId}:`, JSON.stringify(data));

    const state = readManifestStatus(data);
    if (state.state === "done") return state.lrn;
    if (state.state === "failed") {
      throw new BookingAdapterError(
        VENDOR_ID,
        `Delhivery rejected the manifest (job ${jobId}): ${state.reason}. Nothing was booked.`,
        { retriable: false },
      );
    }
    // Still processing. Retriable: Inngest backs off and asks again.
    throw new BookingAdapterError(
      VENDOR_ID,
      `Delhivery is still processing manifest job ${jobId}${state.status ? ` (${state.status})` : ""}.`,
      { retriable: true },
    );
  }

  // -- Pickup ------------------------------------------------------------------------

  async schedulePickup(input: SchedulePickupInput): Promise<void> {
    const accountKey = this.accountFor(input.request);
    const warehouseName =
      splitAccountRef(input.pickupPointId).value || delipackWarehouseName(input.request);
    const body = buildPickupBody(input.request, warehouseName, delipackPickupSlot(new Date()));

    try {
      const result = await createPickupRequest(accountKey, body);
      console.info(`[delipack] pickup request for ${input.request.displayReference}:`, JSON.stringify(result));
    } catch (err) {
      // One pickup per warehouse per day: an existing one collects this LR too.
      if (err instanceof DelipackApiError && err.vendorRefused && isPickupAlreadyBookedMessage(err.message)) {
        return;
      }
      throw this.toBookingError(err);
    }
  }

  // -- Label -------------------------------------------------------------------------

  async fetchLabel(input: { vendorOrderId: string; awbNumber: string }): Promise<LabelFile> {
    const { accountKey } = this.accountForRef(input.vendorOrderId);
    const lrn = input.awbNumber.trim() || (await this.resolveLrn(input.vendorOrderId));

    let data;
    try {
      data = await labelUrls(accountKey, lrn, "std");
    } catch (err) {
      throw this.toBookingError(err);
    }

    const urls = findUrls(data);
    if (urls.length === 0) {
      throw new BookingAdapterError(
        VENDOR_ID,
        `Delipack returned no label URL for LR ${lrn}. Body began: ${JSON.stringify(data).slice(0, 300)}`,
      );
    }
    if (urls.length > 1) {
      console.info(`[delipack] LR ${lrn} has ${urls.length} label files; storing the first.`, urls.length);
    }

    try {
      const file = await downloadUrl(accountKey, urls[0]);
      const ext = file.contentType.includes("png") ? "png" : file.contentType.includes("jpeg") ? "jpg" : "pdf";
      return { bytes: file.bytes, mimeType: file.contentType, fileName: `LR-${lrn}.${ext}` };
    } catch (err) {
      throw this.toBookingError(err);
    }
  }

  // -- Cancel ------------------------------------------------------------------------

  async cancelOrder(vendorOrderId: string): Promise<void> {
    const { accountKey } = this.accountForRef(vendorOrderId);
    const lrn = await this.resolveLrn(vendorOrderId);
    try {
      await cancelLr(accountKey, lrn);
    } catch (err) {
      throw this.toBookingError(err);
    }
  }

  // -- Invoice copy ------------------------------------------------------------------

  /**
   * The goods invoice file, on accounts whose manifests Delhivery refuses
   * without one (North B2BC). Empty on accounts that do not need it: an
   * attachment nobody asked for is one more thing to be refused over.
   */
  private async invoiceAttachments(
    request: CanonicalBookingRequest,
    accountKey: string,
  ): Promise<DelipackManifestAttachment[]> {
    if (!delipackAccountRequiresInvoiceCopy(accountKey)) return [];

    const doc = request.invoiceDocument;
    const account = delipackAccountLabel(accountKey) ?? accountKey;
    if (!doc) {
      throw new BookingAdapterError(
        VENDOR_ID,
        `This shipment was priced on the ${account}, where Delhivery requires the goods invoice with every booking, ` +
          `and no invoice or delivery challan is uploaded on it. Upload the invoice to the shipment's documents, then press Retry. Nothing was sent to Delipack.`,
        { retriable: false },
      );
    }

    let res: Response;
    try {
      res = await fetch(doc.url, { cache: "no-store", signal: AbortSignal.timeout(INVOICE_FETCH_TIMEOUT_MS) });
    } catch (err) {
      // Our own storage being slow is worth another go; nothing went out yet.
      throw new BookingAdapterError(
        VENDOR_ID,
        `Could not read the uploaded invoice (${doc.fileName}) to attach it: ${err instanceof Error ? err.message : String(err)}. Nothing was sent to Delipack.`,
        { retriable: true, cause: err },
      );
    }
    if (!res.ok) {
      throw new BookingAdapterError(
        VENDOR_ID,
        `The uploaded invoice (${doc.fileName}) could not be downloaded (HTTP ${res.status}). Re-upload it, then press Retry. Nothing was sent to Delipack.`,
        { retriable: res.status >= 500, status: res.status },
      );
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (!bytes.length || bytes.length > INVOICE_MAX_BYTES) {
      throw new BookingAdapterError(
        VENDOR_ID,
        `The uploaded invoice (${doc.fileName}) is ${bytes.length ? "over 10 MB" : "empty"}. Upload a smaller PDF or image, then press Retry. Nothing was sent to Delipack.`,
        { retriable: false },
      );
    }

    return [
      {
        bytes,
        fileName: doc.fileName,
        mimeType: doc.mimeType || res.headers.get("content-type") || "application/pdf",
        // invoice_num matches the inv_num the manifest's invoices[] declares
        // (bookingShape.ts), so Delhivery can pair the file with the entry.
        docData: { doc_type: "INVOICE_COPY", doc_meta: { invoice_num: [request.displayReference] } },
      },
    ];
  }

  // -- Errors ------------------------------------------------------------------------

  private dataError(err: unknown): BookingAdapterError {
    if (err instanceof DelipackBookingDataError) {
      return new BookingAdapterError(VENDOR_ID, err.message, { retriable: false, cause: err });
    }
    return this.toBookingError(err);
  }

  /** 4xx refusals are permanent, except 408 / 429; unknowns stay retriable. */
  private toBookingError(err: unknown): BookingAdapterError {
    if (err instanceof BookingAdapterError) return err;
    if (err instanceof DelipackApiError) {
      const s = err.status;
      const permanent = s != null && s >= 400 && s < 500 && s !== 408 && s !== 429;
      return new BookingAdapterError(VENDOR_ID, err.message, { retriable: !permanent, status: s, cause: err });
    }
    return new BookingAdapterError(VENDOR_ID, err instanceof Error ? err.message : "Unknown Delipack error", {
      cause: err,
    });
  }

  /** For the manifest call only: never retry on a maybe. */
  private toCreateOrderError(err: unknown): BookingAdapterError {
    // A pickup point registered moments ago that Delhivery has not finished
    // setting up. A refusal, so nothing was created, and it clears on its own
    // within a minute or two: worth Inngest's backoff, unlike other refusals.
    if (err instanceof DelipackApiError && err.vendorRefused && /has not been configured/i.test(err.message)) {
      return new BookingAdapterError(
        VENDOR_ID,
        `${err.message} (Delhivery is still setting up this pickup location; nothing was created. Retrying shortly.)`,
        { retriable: true, status: err.status, cause: err },
      );
    }
    if (err instanceof DelipackApiError && err.vendorRefused && err.status != null && err.status < 500) {
      return new BookingAdapterError(
        VENDOR_ID,
        `${err.message} (Delipack refused the manifest, so nothing was created.)`,
        { retriable: false, status: err.status, cause: err },
      );
    }
    const message = err instanceof Error ? err.message : String(err);
    return new BookingAdapterError(
      VENDOR_ID,
      `The Delipack manifest did not complete and did not say why: ${message}. ` +
        `Delhivery's API cannot be asked whether it landed, so this will NOT be retried automatically. ` +
        `Check the Delipack panel for an LR before re-driving this booking, or a second consignment will be created.`,
      { retriable: false, cause: err, outcomeUnknown: true },
    );
  }
}
