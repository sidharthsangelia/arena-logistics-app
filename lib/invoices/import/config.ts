/**
 * lib/invoices/import/config.ts
 *
 * The shapes behind bulk invoice import, and the knowledge that lets a vendor's
 * spreadsheet map itself: what each kind of column means, the charge names
 * Arena prints, and Delipack's sheet as it arrives today.
 *
 * Pure and dependency free on purpose. The review screen runs the same code in
 * the browser to show the admin what will be issued, and the issue action runs
 * it again on the server as the authority. See derive.ts.
 */

import { z } from "zod";

// ---------------------------------------------------------------------------
// What a column can be
// ---------------------------------------------------------------------------

/**
 * - field:       a fact the invoice has its own place for (AWB, consignee...).
 * - detail:      printed with the shipment under a label the admin chooses.
 * - charge:      billed to the customer, with any markup, under a printed name.
 * - unbilled:    money the vendor charged Arena that is not passed on.
 * - derived:     a total of other columns in the sheet. Never billed, because
 *                billing it would bill its parts twice.
 * - vendorTotal: the vendor's own pre-tax total for the row. Used only to
 *                check that the money columns add up.
 * - ignore:      not used and not printed.
 * - undecided:   nobody has said yet. A batch cannot issue while a column that
 *                has values is undecided, because guessing about money is how
 *                a customer gets billed for something Arena never paid.
 */
export const IMPORT_COLUMN_ROLES = [
  "field",
  "detail",
  "charge",
  "unbilled",
  "derived",
  "vendorTotal",
  "ignore",
  "undecided",
] as const;
export type ImportColumnRole = (typeof IMPORT_COLUMN_ROLES)[number];

export const IMPORT_ROLE_LABELS: Record<ImportColumnRole, string> = {
  field: "Shipment detail",
  detail: "Print as extra detail",
  charge: "Bill as a charge",
  unbilled: "Money, not billed",
  derived: "Total of other columns",
  vendorTotal: "Vendor's taxable total",
  ignore: "Don't use",
  undecided: "Needs a decision",
};

/** The invoice's own places for shipment facts. */
export const IMPORT_FIELDS = {
  awb: "AWB / waybill no.",
  orderId: "Order ID / reference",
  consignee: "Consignee",
  shipper: "Shipper",
  pickupDate: "Pickup date",
  bookingDate: "Booking date",
  pieces: "Pieces / boxes",
  chargeableWeight: "Chargeable weight (kg)",
  grossWeight: "Gross weight (kg)",
  goods: "Goods description",
  originCity: "Origin city",
  originHub: "Origin hub (state in brackets)",
  originPin: "Origin pincode",
  destinationCity: "Destination city",
  destinationHub: "Destination hub (state in brackets)",
  destinationPin: "Destination pincode",
  shipperInvoiceNo: "Shipper invoice no.",
  serviceType: "Service",
} as const;
export type ImportField = keyof typeof IMPORT_FIELDS;
export const IMPORT_FIELD_KEYS = Object.keys(IMPORT_FIELDS) as ImportField[];

export interface ImportColumnConfig {
  /** The header exactly as the vendor wrote it. */
  header: string;
  role: ImportColumnRole;
  field?: ImportField;
  /** What prints, for a detail or a charge. */
  label?: string;
  /**
   * True when the setup was guessed from the header rather than chosen by a
   * person. Guesses apply, but the review screen points them out.
   */
  guessed?: boolean;
}

export const importColumnSchema = z
  .object({
    header: z.string().min(1).max(200),
    role: z.enum(IMPORT_COLUMN_ROLES),
    field: z.enum(IMPORT_FIELD_KEYS as [ImportField, ...ImportField[]]).optional(),
    label: z.string().trim().max(40, "Printed names are at most 40 characters.").optional(),
    guessed: z.boolean().optional(),
  })
  .superRefine((c, ctx) => {
    if (c.role === "field" && !c.field) {
      ctx.addIssue({ code: "custom", message: `Pick which detail "${c.header}" is.` });
    }
    if ((c.role === "charge" || c.role === "detail") && !c.label?.trim()) {
      ctx.addIssue({ code: "custom", message: `Give "${c.header}" a printed name.` });
    }
  });

/** Roles whose values are rupees and count towards the vendor's total. */
export function isMoneyRole(role: ImportColumnRole): boolean {
  return role === "charge" || role === "unbilled";
}

// ---------------------------------------------------------------------------
// Header matching
// ---------------------------------------------------------------------------

/** "ROV/Insurance " and "rov insurance" are the same column. */
export function headerKey(header: string): string {
  return header.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

// ---------------------------------------------------------------------------
// Charge names Arena prints
// ---------------------------------------------------------------------------

/**
 * The normalised names offered for a charge, each with the header words that
 * suggest it. An admin can still type anything, or print the vendor's own
 * header unchanged. Two columns given the same name print as one line.
 */
export const CHARGE_LABELS: Array<{ label: string; match: RegExp }> = [
  { label: "Freight", match: /^(base)?(freight|frt)(charges?)?$|^basefreight|^freightcharge/ },
  { label: "Fuel surcharge", match: /fsc|fuel/ },
  { label: "RTO freight", match: /^rto/ },
  { label: "Insurance (ROV)", match: /rov|insurance|risk/ },
  { label: "COD charges", match: /^cod(charges?|fee)/ },
  { label: "Docket charge", match: /waybill|docket|awbcharge|awbfee/ },
  { label: "ODA charge", match: /^(destination)?oda|outofdelivery/ },
  { label: "Pickup ODA charge", match: /^pickupoda|^originoda/ },
  { label: "Appointment delivery charge", match: /appointment/ },
  { label: "Demurrage", match: /demurrage|holdcharge/ },
  { label: "Green tax", match: /green/ },
  { label: "Re-attempt charge", match: /reattemptcharge|redelivery/ },
  { label: "First mile charge", match: /^fm(cost|charge)|firstmile/ },
  { label: "Last mile charge", match: /^lm(cost|charge)|lastmile/ },
  { label: "Heavy shipment handling", match: /handling|heavy/ },
  { label: "Sunday delivery or pickup charge", match: /sunday|holiday/ },
  { label: "Machinery charge", match: /machinery/ },
  { label: "Manpower charge", match: /manpower|labour|labor/ },
  { label: "Ad hoc vehicle charge", match: /adhoc|vehicle/ },
  { label: "Mathadi union charge", match: /mathadi/ },
  { label: "Special delivery area charge", match: /specialdelivery/ },
  { label: "Cheque handling charge", match: /^cheque|^check/ },
  { label: "POD charge", match: /^pod(charge)?$|podcharge/ },
  { label: "CSD charge", match: /^csd/ },
  { label: "Mall delivery charge", match: /mall/ },
  { label: "Floor delivery charge", match: /floor/ },
  { label: "Additional charge", match: /^additional(charge)?s?$/ },
  { label: "Handling charge", match: /^handling$/ },
];

export function suggestChargeLabel(header: string): string | null {
  const key = headerKey(header);
  return CHARGE_LABELS.find((c) => c.match.test(key))?.label ?? null;
}

// ---------------------------------------------------------------------------
// Guessing a column from its header
// ---------------------------------------------------------------------------

const FIELD_MATCHERS: Array<{ field: ImportField; match: RegExp }> = [
  { field: "awb", match: /^(master)?(waybill|awb|airwaybill)(no|number)?$|^trackingno/ },
  { field: "orderId", match: /^(order|ref|reference)(id|no|number)?$/ },
  { field: "consignee", match: /^consignee(name)?$|^receiver(name)?$/ },
  { field: "shipper", match: /^(consignor|shipper|sender)(name)?$/ },
  { field: "pickupDate", match: /^pickup(date)?$|^pickedup(date|on)?$|^shipdate$|^shipmentdate$/ },
  { field: "bookingDate", match: /^booking(date)?$|^bookedon$/ },
  { field: "pieces", match: /^(countof)?(boxes|pieces|pcs|packages|noofboxes|noofpieces)$/ },
  { field: "chargeableWeight", match: /^(billed|chargeable|charged)weight/ },
  { field: "grossWeight", match: /^(gross|actual|dead)weight/ },
  { field: "goods", match: /^(product|item|goods)(name|description)?$|^contents?$/ },
  { field: "originCity", match: /^origin(city)?$|^fromcity$/ },
  { field: "originHub", match: /^origin(center|centre|hub)$/ },
  { field: "originPin", match: /^origin(pin|pincode|postalcode)$|^pickuppin/ },
  { field: "destinationCity", match: /^destination(city)?$|^tocity$/ },
  { field: "destinationHub", match: /^destination(center|centre|hub)$/ },
  { field: "destinationPin", match: /^destination(pin|pincode|postalcode)$|^deliverypin/ },
  { field: "shipperInvoiceNo", match: /^shipperinvoice(no|number)?$|^sellerinvoice/ },
  { field: "serviceType", match: /^(service|mode)(type)?$/ },
];

const IGNORE_MATCHERS = [
  /gstin$/,
  /^igst$|^cgst$|^sgst$|^gst$|^tax(amount)?$/,
  /^total(amount)?$|^grandtotal$|^netamount$/,
  /link$|url$/,
  /^status$|^remarks?$|^bookingremark$/,
  /^(invoice|bill)(numbers?|no)(s)?$|^originalinvoice$/,
  /^clientname$|^billingtype$/,
  /^noof/,
  /^rate$/,
];

/**
 * Turn a header nobody has configured into a starting point. Confident matches
 * apply with `guessed` set; anything that might be money and matches nothing
 * stays undecided, because an unknown rupee column is exactly the thing that
 * must not be silently billed or silently dropped.
 */
export function guessColumn(header: string, sample: unknown): ImportColumnConfig {
  const key = headerKey(header);

  const field = FIELD_MATCHERS.find((m) => m.match.test(key));
  if (field) return { header, role: "field", field: field.field, guessed: true };

  if (/^(subtotal|forward|totalfreight)/.test(key)) {
    return { header, role: "derived", guessed: true };
  }
  if (/^taxable(amount|value)?$/.test(key)) {
    return { header, role: "vendorTotal", guessed: true };
  }
  if (IGNORE_MATCHERS.some((m) => m.test(key))) {
    return { header, role: "ignore", guessed: true };
  }

  const charge = suggestChargeLabel(header);
  if (charge) return { header, role: "charge", label: charge, guessed: true };

  // A column of words is a fact about the shipment, safe to print or skip. A
  // column of numbers might be money, and that is a decision for a person.
  if (typeof sample === "string" && sample.trim() && Number.isNaN(Number(sample))) {
    return { header, role: "ignore", guessed: true };
  }
  return { header, role: "undecided" };
}

/**
 * The setup for every header in a file: the profile's saved entry where the
 * vendor has sent that header before, a guess where it has not.
 */
export function resolveColumns(
  headers: string[],
  saved: ImportColumnConfig[],
  samples: Record<string, unknown>,
): ImportColumnConfig[] {
  const byKey = new Map(saved.map((c) => [headerKey(c.header), c]));
  return headers.map((header) => {
    const known = byKey.get(headerKey(header));
    return known ? { ...known, header } : guessColumn(header, samples[header]);
  });
}

// ---------------------------------------------------------------------------
// Markup
// ---------------------------------------------------------------------------

export const MARGIN_KINDS = ["FLAT", "PERCENT"] as const;
export type MarginKind = (typeof MARGIN_KINDS)[number];

/** Added to one charge column, on every shipment the rule covers. */
export interface MarginRule {
  header: string;
  kind: MarginKind;
  value: number;
}

export const marginRuleSchema = z.object({
  header: z.string().min(1).max(200),
  kind: z.enum(MARGIN_KINDS),
  value: z
    .number()
    .finite()
    .min(0, "Markup cannot be negative.")
    .max(100000, "That markup is too large."),
});

/** Above these the screen asks "are you sure", it does not refuse. */
export const MARGIN_WARN_PERCENT = 25;
export const MARGIN_WARN_FLAT = 500;

// ---------------------------------------------------------------------------
// Who each shipment is billed to
// ---------------------------------------------------------------------------

/**
 * Sheet rows `fromRow` to `toRow`, both inclusive, billed to one customer with
 * one set of markup rules. Rows are the numbers Excel shows, so an admin
 * reading the file can type exactly what they see.
 */
export interface ImportAssignment {
  id: string;
  fromRow: number;
  toRow: number;
  billingPartyId: string;
  /** Display only. The party is looked up again on issue. */
  partyName: string;
  margins: MarginRule[];
}

export const importAssignmentSchema = z
  .object({
    id: z.string().min(1).max(40),
    fromRow: z.number().int().min(1),
    toRow: z.number().int().min(1),
    // Empty while the admin has not picked yet. Saved as it stands; the
    // derivation blocks issue until every range has a customer.
    billingPartyId: z.string(),
    partyName: z.string().max(300),
    margins: z.array(marginRuleSchema).max(80),
  });

export const importSettingsSchema = z.object({
  assignments: z.array(importAssignmentSchema).max(200),
  excludedRows: z.array(z.number().int().min(1)).max(5000),
  issueDate: z.string().nullable(),
  paymentTerms: z.string().max(40).nullable(),
});
export type ImportSettings = z.infer<typeof importSettingsSchema>;

// ---------------------------------------------------------------------------
// Limits
// ---------------------------------------------------------------------------

export const IMPORT_MAX_FILE_BYTES = 4 * 1024 * 1024;
export const IMPORT_MAX_ROWS = 3000;
/** Printed extra details per shipment. The PDF's fact run wraps past this. */
export const IMPORT_MAX_DETAILS = 8;
/** PDFs per ZIP download. */
export const IMPORT_MAX_ZIP = 1000;

/** Every charge on an imported domestic shipment is a taxable courier service. */
export const IMPORT_SAC_CODE = "996812";
export const IMPORT_GST_PERCENT = 18;

// ---------------------------------------------------------------------------
// Delipack, as their sheet arrives today
// ---------------------------------------------------------------------------

const charge = (header: string, label: string): ImportColumnConfig => ({
  header,
  role: "charge",
  label,
});
const field = (header: string, f: ImportField): ImportColumnConfig => ({
  header,
  role: "field",
  field: f,
});
const detail = (header: string, label: string): ImportColumnConfig => ({
  header,
  role: "detail",
  label,
});
const ignore = (header: string): ImportColumnConfig => ({ header, role: "ignore" });

/**
 * Read off the November 2026 "Arena Bill Summary Data" file. Things worth
 * knowing about it, all measured on that file:
 *
 * - It has no bill-to details at all (Consignor Name is empty on every row), so
 *   the customer always comes from the admin's row ranges.
 * - LRN is unique and always present. Master Waybill is not safe as a key:
 *   Excel had already rounded eleven of them to 22300000000000.
 * - Forward Freight is Freight + FSC and Total Freight is Forward + RTO, so
 *   both are totals and must never be billed.
 * - The vendor's Sub Total adds "No. of Hold Days", a count, as rupees.
 *   Checking against Taxable amount catches exactly that.
 * - "1 Rs" is Billed Weight times one rupee. What it is for is not known yet,
 *   so it ships undecided and blocks the first batch until somebody decides.
 */
export const DELIPACK_PROFILE: {
  name: string;
  keyHeader: string;
  columns: ImportColumnConfig[];
} = {
  name: "Delipack",
  keyHeader: "LRN",
  columns: [
    field("Master Waybill", "awb"),
    ignore("Invoice Number(s)"),
    ignore("Original Invoice"),
    field("Count Of Boxes", "pieces"),
    ignore("Client Name"),
    field("Consignor Name", "shipper"),
    field("Consignee Name", "consignee"),
    field("Order ID", "orderId"),
    detail("LRN", "LRN"),
    ignore("Booking Remark"),
    field("Pickup Date", "pickupDate"),
    detail("Delivered Date", "Delivered"),
    field("Origin Center", "originHub"),
    field("Destination Center", "destinationHub"),
    field("Origin city", "originCity"),
    field("Destination city", "destinationCity"),
    field("Destination Pin", "destinationPin"),
    ignore("Billing Type"),
    detail("Product Type", "Payment"),
    field("Product Name", "goods"),
    detail("Product Value", "Declared value"),
    detail("COD amount", "COD amount"),
    ignore("Status"),
    ignore("Rate"),
    field("Billed Weight", "chargeableWeight"),
    charge("Freight Charges", "Freight"),
    charge("FSC Charges", "Fuel surcharge"),
    { header: "Forward Freight (Frt + FSC)", role: "derived" },
    charge("RTO Freight (Frt + FSC)", "RTO freight"),
    { header: "Total Freight (Fwd + RTO)", role: "derived" },
    charge("ROV/Insurance", "Insurance (ROV)"),
    charge("COD Charges", "COD charges"),
    charge("Waybill Charge", "Docket charge"),
    charge("FM Cost", "First mile charge"),
    charge("LM Cost", "Last mile charge"),
    charge("Green tax", "Green tax"),
    charge("Additional Charge", "Additional charge"),
    charge("Appointment Charge", "Appointment delivery charge"),
    charge("Handling Charges (Heavy Shipment)", "Heavy shipment handling"),
    charge("Sunday Delivery/Pickup Charges", "Sunday delivery or pickup charge"),
    charge("Additional Machinery Charges", "Machinery charge"),
    charge("Additional Manpower Charges", "Manpower charge"),
    charge("Adhoc Vehicle Charges", "Ad hoc vehicle charge"),
    charge("Mathadi Union Charges", "Mathadi union charge"),
    charge("Special Delivery Areas Charges", "Special delivery area charge"),
    ignore("No. of Reattempt"),
    charge("Re-attempt Charge", "Re-attempt charge"),
    charge("Cheque", "Cheque handling charge"),
    charge("POD Charge", "POD charge"),
    charge("CSD Charge", "CSD charge"),
    charge("Pick up ODA", "Pickup ODA charge"),
    charge("Destination ODA", "ODA charge"),
    charge("Fuel Hike", "Fuel surcharge"),
    ignore("No. of Hold Days"),
    charge("Demurrage Charge", "Demurrage"),
    charge("Mall Delivery Charges", "Mall delivery charge"),
    charge("Floor Delivery Charges", "Floor delivery charge"),
    { header: "Sub Total", role: "derived" },
    { header: "1 Rs", role: "undecided" },
    { header: "Taxable amount", role: "vendorTotal" },
    ignore("IGST"),
    ignore("Total Amount"),
    ignore("POD Link"),
    ignore("client_gstin"),
    ignore("delhivery_gstin"),
    field("Shipper Invoice No.", "shipperInvoiceNo"),
  ],
};

/** Profiles the app knows before anybody has saved one. */
export const BUILT_IN_PROFILES = [DELIPACK_PROFILE];

/**
 * How well a file's headers match a profile, 0 to 1. Used to pick the vendor
 * for an upload when the admin has not said.
 */
export function profileMatchScore(
  headers: string[],
  columns: ImportColumnConfig[],
): number {
  if (headers.length === 0) return 0;
  const known = new Set(columns.map((c) => headerKey(c.header)));
  const hits = headers.filter((h) => known.has(headerKey(h))).length;
  return hits / headers.length;
}

// ---------------------------------------------------------------------------
// What the review screen and list read
// ---------------------------------------------------------------------------

export interface ImportParseNote {
  sheetRow: number | null;
  message: string;
}

/** A cell as stored: text, a number, or null. Dates are "YYYY-MM-DDTHH:mm:ss" wall time. */
export type ImportCell = string | number | null;

export interface ImportRawRow {
  sheetRow: number;
  raw: Record<string, ImportCell>;
}

/** Headers whose numbers Excel rounded before the file reached us. */
export const DAMAGED_FLAG_KEY = "__damaged";

export interface ImportPartyInfo {
  id: string;
  legalName: string;
  gstin: string | null;
  stateCode: string | null;
  deleted: boolean;
}
