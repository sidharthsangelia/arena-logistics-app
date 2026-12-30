/**
 * lib/ledger/config.ts
 *
 * Shared labels, enums and limits for the admin ledger. PURE MODULE: imported by
 * client components, so nothing here may touch prisma, env or secrets.
 */

export const LEDGER_BASE_PATH = "/arena-dashboard/ledger";

/** How long a right PIN keeps the ledger open on one device. */
export const LEDGER_UNLOCK_HOURS = 8;

/** How the business splits for margin. A shipment with door pickup is two legs. */
export const BUSINESS_LINES = ["INTERNATIONAL", "DOMESTIC", "FIRST_MILE", "OFF_PLATFORM"] as const;
export type BusinessLine = (typeof BUSINESS_LINES)[number];

export const BUSINESS_LINE_LABELS: Record<BusinessLine, string> = {
  INTERNATIONAL: "International",
  DOMESTIC: "Domestic",
  FIRST_MILE: "First mile pickup",
  OFF_PLATFORM: "Off-platform (manual invoices)",
};

/**
 * Where a sale stands. BILLED and DISPUTE arrive with vendor bills (phase 2);
 * until then every live sale is ESTIMATED.
 */
export const PNL_STATES = ["ESTIMATED", "BILLED", "DISPUTE", "CANCELLED", "NO_COST"] as const;
export type PnlState = (typeof PNL_STATES)[number];

export const PNL_STATE_LABELS: Record<PnlState, string> = {
  ESTIMATED: "Estimated",
  BILLED: "Billed",
  DISPUTE: "Dispute",
  CANCELLED: "Cancelled",
  NO_COST: "No cost recorded",
};

export const PNL_STATE_HINTS: Record<PnlState, string> = {
  ESTIMATED: "Cost is the vendor price at booking. It is corrected when the vendor's bill is matched.",
  BILLED: "Cost comes from the vendor's bill.",
  DISPUTE: "The vendor's bill differs from what we expected by more than the allowed limit.",
  CANCELLED: "Booking cancelled and refunded. No revenue counted.",
  NO_COST: "We hold no vendor cost for this sale, so it is left out of margin.",
};

/** Customer kinds, for the BA vs standard slice. */
export const CUSTOMER_KINDS = ["BA", "STANDARD", "BILLING_ONLY"] as const;
export type CustomerKind = (typeof CUSTOMER_KINDS)[number];

export const CUSTOMER_KIND_LABELS: Record<CustomerKind, string> = {
  BA: "Business associate",
  STANDARD: "Standard account",
  BILLING_ONLY: "Billing customer",
};

/** What the margin tables can be grouped by. */
export const MARGIN_SLICES = ["customer", "vendor", "destination", "businessLine"] as const;
export type MarginSlice = (typeof MARGIN_SLICES)[number];

export const MARGIN_SLICE_LABELS: Record<MarginSlice, string> = {
  customer: "Customer",
  vendor: "Vendor",
  destination: "Destination",
  businessLine: "Business line",
};

/** Aging buckets for money owed to us, in days since the bill. */
export const AGING_BUCKETS = [
  { key: "d0", label: "0 to 30 days", min: 0, max: 30 },
  { key: "d31", label: "31 to 60 days", min: 31, max: 60 },
  { key: "d61", label: "61 to 90 days", min: 61, max: 90 },
  { key: "d90", label: "Over 90 days", min: 91, max: Infinity },
] as const;
export type AgingKey = (typeof AGING_BUCKETS)[number]["key"];

/** Owed for longer than this counts as late on the overview and in the email. */
export const LATE_AFTER_DAYS = 30;

/** Vendor ids from lib/rate-adapters to the name staff know them by. */
export const VENDOR_LABELS: Record<string, string> = {
  shipmozo: "Shipmozo",
  aramex: "Aramex",
  skart: "sKart",
  speedopost: "SpeedoPost",
  shipglobal: "ShipGlobal",
  delipack: "Delipack",
};

export function vendorLabel(id: string | null | undefined, fallbackName?: string | null): string {
  if (id && VENDOR_LABELS[id.toLowerCase()]) return VENDOR_LABELS[id.toLowerCase()];
  return fallbackName?.trim() || id || "Unknown vendor";
}

export const LEDGER_PAGE_SIZE = 25;
export const LEDGER_PAGE_SIZES = [25, 50, 100] as const;

/** The widest date range one table or export request may ask for. */
export const MAX_RANGE_DAYS = 400;
