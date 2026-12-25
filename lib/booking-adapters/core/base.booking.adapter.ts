/**
 * BASE BOOKING ADAPTER (Abstract)
 * -----------------------------------------------------------------------------
 * Every domestic courier vendor extends this. Unlike the rate adapter, which
 * has one public method, booking is a sequence of calls that each fail for
 * their own reasons, so the contract is a set of small operations rather than
 * one `book()`.
 *
 * THAT SHAPE IS DELIBERATE. The caller is a durable Inngest function that runs
 * one operation per step. Steps memoise, so an order that was pushed and then
 * failed to get a courier resumes at the assign — it does not push a second
 * order. Collapsing this into a single `book()` would make every retry start
 * from the beginning, and a duplicated parcel is a real cost to a real
 * customer.
 *
 * HOW TO ADD A NEW DOMESTIC VENDOR
 * -----------------------------------------------------------------------------
 *   1. Create lib/booking-adapters/vendors/<vendor>/
 *   2. Write <vendor>.booking.adapter.ts extending BaseBookingAdapter
 *   3. Register it in vendors/domestic.booking.index.ts
 *   Nothing else changes: the job, the ops screens and the schema are all
 *   written against this interface.
 */

import type {
  AssignedCarrier,
  CanonicalBookingRequest,
  CreateOrderResult,
  ExistingOrder,
  LabelFile,
  PickupPointResult,
  SchedulePickupInput,
} from "./types";

/**
 * One failure type for the whole layer, so the job has a single thing to catch.
 *
 * `retriable` is the field that matters. The job turns `retriable: false` into
 * an Inngest NonRetriableError, which stops it burning four more attempts on
 * something that cannot succeed — a pincode the vendor does not serve, an API
 * key that is wrong. Default is true, because an unrecognised failure is more
 * often the network than the request.
 */
export class BookingAdapterError extends Error {
  readonly vendorId: string;
  readonly retriable: boolean;
  readonly status?: number;
  /**
   * The order call went out and we cannot tell whether it landed (no answer,
   * an unreadable one, or an acceptance with no id). Only then does the booking
   * job keep its "pushed, unanswered" marker. Every other failure, retriable or
   * not, created nothing at the vendor.
   */
  readonly outcomeUnknown: boolean;

  constructor(
    vendorId: string,
    message: string,
    opts?: { retriable?: boolean; status?: number; cause?: unknown; outcomeUnknown?: boolean },
  ) {
    super(message, opts?.cause ? { cause: opts.cause } : undefined);
    this.name = "BookingAdapterError";
    this.vendorId = vendorId;
    this.retriable = opts?.retriable ?? true;
    this.status = opts?.status;
    this.outcomeUnknown = opts?.outcomeUnknown ?? false;
  }
}

/**
 * `instanceof BookingAdapterError` across module boundaries is not reliable:
 * the Next dev server compiled the SpeedoPost adapter and the Inngest job into
 * separate bundles, each with its own copy of the class, and a permanent
 * adapter error was read as an unknown crash and retried (2026-12-22). Code
 * that receives an error from an adapter checks with this instead.
 */
export function isBookingAdapterError(err: unknown): err is BookingAdapterError {
  if (err instanceof BookingAdapterError) return true;
  return (
    err instanceof Error &&
    err.name === "BookingAdapterError" &&
    typeof (err as { retriable?: unknown }).retriable === "boolean"
  );
}

export abstract class BaseBookingAdapter {
  /** Unique machine-readable key. Matches the rate adapter's vendorId. */
  abstract readonly vendorId: string;

  /** Human-readable label for logs, errors and the ops screens. */
  abstract readonly vendorName: string;

  /** False when the credentials are missing. Checked before anything is pushed. */
  abstract isConfigured(): boolean;

  /**
   * WHICH setting is missing, when `isConfigured` is false.
   *
   * Exists because "credentials are not configured" is the wrong sentence for
   * some vendors and sends the reader to check a username and password that
   * were correct all along. SpeedoPost, for example, needs a `clientCode`
   * alongside its login, and that is not a credential in any sense the reader
   * would recognise.
   *
   * Default is null, meaning "nothing more specific to say", and the caller
   * falls back to the generic wording. Override it to name the variable.
   */
  configurationGap(): string | null {
    return null;
  }

  /**
   * Register (or reuse) the pickup location with the vendor.
   *
   * Vendors that take the pickup address inline should return
   * `{ pickupPointId: null }` and do nothing.
   */
  abstract ensurePickupPoint(
    request: CanonicalBookingRequest,
  ): Promise<PickupPointResult>;

  /** Create the order. Must not assign a courier — that is the next step. */
  abstract createOrder(
    request: CanonicalBookingRequest,
    pickupPointId: string | null,
  ): Promise<CreateOrderResult>;

  /**
   * Assign the service the customer paid for and return its waybill.
   *
   * `courierId` absent means the caller has explicitly accepted an auto-assign;
   * an adapter must never quietly substitute a courier of its own choosing.
   */
  abstract assignCarrier(input: {
    vendorOrderId: string;
    courierId?: string | null;
  }): Promise<AssignedCarrier>;

  /** The printable waybill. Bytes, so the caller can store it anywhere. */
  abstract fetchLabel(input: {
    vendorOrderId: string;
    awbNumber: string;
  }): Promise<LabelFile>;

  /**
   * Ask the vendor to schedule the physical pickup.
   *
   * Optional by default because several vendors schedule automatically on
   * assign. Failing here must never undo an assigned order, so the caller
   * treats it as best-effort.
   *
   * Takes the whole booking rather than just the order id: vendors disagree
   * about what a pickup hangs off. Shipmozo attaches it to the order, SpeedoPost
   * to a warehouse and a carrier. See SchedulePickupInput.
   */
  async schedulePickup(input: SchedulePickupInput): Promise<void> {
    void input;
  }

  /** Cancel the order at the vendor. Used by ops, never automatically. */
  abstract cancelOrder(vendorOrderId: string): Promise<void>;

  /**
   * Best-effort "do you already have this?" lookup, keyed on OUR reference.
   *
   * Exists for exactly one failure: the create call landed at the vendor and
   * the response was lost in transit. A blind retry in that state creates a
   * second parcel. Adapters that cannot answer should return null rather than
   * throw — a failed lookup must not fail the booking.
   */
  async findExistingOrder(reference: string): Promise<ExistingOrder | null> {
    void reference;
    return null;
  }

  /**
   * Whether findExistingOrder really asks the vendor. False for vendors with
   * no order lookup (SpeedoPost, Delipack). For those, the booking job refuses
   * to send a second order after an attempt that reached the vendor and never
   * came back, because nothing can tell it whether the first one landed.
   */
  readonly canFindExistingOrder: boolean = false;
}
