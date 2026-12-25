/**
 * lib/invoices/import/derive.ts
 *
 * Turns stored spreadsheet rows, the column setup and the admin's choices into
 * exactly what each invoice will say, plus everything that is wrong with it.
 *
 * Pure, so it runs twice with the same answer: in the browser while the admin
 * edits (instant preview, no round trip), and on the server when they press
 * Issue, where it is the authority. The server never trusts a figure the
 * browser sends; it re-derives and compares.
 */

import {
  DAMAGED_FLAG_KEY,
  IMPORT_GST_PERCENT,
  IMPORT_MAX_DETAILS,
  headerKey,
  importColumnSchema,
  isMoneyRole,
  type ImportAssignment,
  type ImportCell,
  type ImportColumnConfig,
  type ImportField,
  type ImportPartyInfo,
  type ImportRawRow,
  type MarginRule,
} from "./config";

// ---------------------------------------------------------------------------
// Output shapes
// ---------------------------------------------------------------------------

export interface DerivedCharge {
  label: string;
  /** Vendor columns that make up this line, in file order. */
  headers: string[];
  cost: number;
  margin: number;
  amount: number;
}

export interface DerivedShipment {
  awb: string | null;
  orderId: string | null;
  consignee: string | null;
  shipper: string | null;
  /** ISO instants. */
  pickupDate: string | null;
  bookingDate: string | null;
  pieces: number | null;
  chargeableWeightKg: number | null;
  grossWeightKg: number | null;
  goods: string | null;
  origin: string | null;
  originCity: string | null;
  originState: string | null;
  originPin: string | null;
  destination: string | null;
  destinationCity: string | null;
  destinationState: string | null;
  destinationPin: string | null;
  shipperInvoiceNo: string | null;
  serviceType: string | null;
}

export interface DerivedRow {
  sheetRow: number;
  key: string | null;
  excluded: boolean;
  assignmentId: string | null;
  billingPartyId: string | null;
  partyName: string | null;
  shipment: DerivedShipment;
  details: Array<{ label: string; value: string }>;
  charges: DerivedCharge[];
  cost: number;
  margin: number;
  taxable: number;
  /** An estimate for the screen. The issue path computes the real figure. */
  gst: number;
  total: number;
  vendorTotal: number | null;
  errors: string[];
  warnings: string[];
}

export interface DerivedBatch {
  rows: DerivedRow[];
  /** Reasons the batch cannot be issued as it stands. Empty means ready. */
  blockers: string[];
  counts: {
    total: number;
    included: number;
    excluded: number;
    unassigned: number;
    withErrors: number;
    withWarnings: number;
  };
  totals: { cost: number; margin: number; taxable: number; gst: number; total: number };
  /** Undecided columns that actually hold values in the rows being billed. */
  undecidedWithValues: string[];
  ready: boolean;
}

export interface DeriveInput {
  rows: ImportRawRow[];
  columns: ImportColumnConfig[];
  keyHeader: string;
  assignments: ImportAssignment[];
  excludedRows: number[];
  parties: Record<string, ImportPartyInfo>;
  /** Shipment key to the invoice number it was already billed on. */
  alreadyBilled: Record<string, string>;
  issueDate: string | null;
  /** "Now", passed in so the date checks are testable. */
  now?: Date;
}

// ---------------------------------------------------------------------------
// Small readers
// ---------------------------------------------------------------------------

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * A money cell. Empty, a dash and "NA" are zero, because that is what a vendor
 * means by them. Anything else that is not a number is NaN, and the caller
 * reports it: a charge that cannot be read must not become zero quietly.
 */
export function readMoney(cell: ImportCell | undefined): number {
  if (cell === null || cell === undefined) return 0;
  if (typeof cell === "number") return cell;
  const text = cell.replace(/[₹,\s]|rs\.?|inr/gi, "");
  if (text === "" || /^(-+|na|n\/a|nil)$/i.test(text)) return 0;
  if (/^\(\d+(\.\d+)?\)$/.test(text)) return -Number(text.slice(1, -1));
  const n = Number(text);
  return Number.isFinite(n) ? n : Number.NaN;
}

function readNumber(cell: ImportCell | undefined): number | null {
  if (cell === null || cell === undefined || cell === "") return null;
  const n = readMoney(cell);
  return Number.isFinite(n) ? n : null;
}

/** Text form of an identifier. 5 stays "5", never "5.0". */
export function readText(cell: ImportCell | undefined): string | null {
  if (cell === null || cell === undefined) return null;
  if (typeof cell === "number") {
    return Number.isInteger(cell) ? String(cell) : String(cell);
  }
  const t = cell.trim();
  return t === "" ? null : t;
}

const IST_OFFSET_MINUTES = 330;

function wallToInstant(
  y: number,
  mo: number,
  d: number,
  h = 0,
  mi = 0,
  s = 0,
): string | null {
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) return null;
  const ms = Date.UTC(y, mo - 1, d, h, mi, s) - IST_OFFSET_MINUTES * 60_000;
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/**
 * A date cell, read as India time, to an ISO instant. Accepts what parse.ts
 * stores for real Excel dates, day-first text (the Indian order, never the
 * American one), and a bare Excel serial number.
 */
export function readDate(cell: ImportCell | undefined): string | null {
  if (cell === null || cell === undefined || cell === "") return null;

  if (typeof cell === "number") {
    // Excel serial: days since 1899-12-30. Only a plausible range.
    if (cell < 30000 || cell > 80000) return null;
    const ms = Math.round((cell - 25569) * 86_400_000);
    const d = new Date(ms);
    return wallToInstant(
      d.getUTCFullYear(),
      d.getUTCMonth() + 1,
      d.getUTCDate(),
      d.getUTCHours(),
      d.getUTCMinutes(),
    );
  }

  const text = cell.trim();
  let m = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) {
    return wallToInstant(+m[1], +m[2], +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
  }
  m = text.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:[ ,T]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) {
    const year = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    return wallToInstant(year, +m[2], +m[1], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
  }
  return null;
}

/** "13/11/26", for a printed date detail. */
export function shortIstDate(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    timeZone: "Asia/Kolkata",
  }).format(new Date(iso));
}

function titleCase(text: string): string {
  return text
    .toLowerCase()
    .replace(/\b([a-z])/g, (c) => c.toUpperCase())
    .trim();
}

/**
 * "SUDARSHAN PHARMA, SUDARSHAN PHARMA" is one name written twice by the
 * vendor's system (name, then company). Print it once. Two different halves
 * are kept as written.
 */
export function cleanPartyName(text: string | null): string | null {
  if (!text) return null;
  const parts = text.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length === 2) {
    const a = parts[0]!.replace(/[-.,\s]+$/, "");
    const b = parts[1]!.replace(/[-.,\s]+$/, "");
    if (headerKey(a) === headerKey(b)) return a;
  }
  return text.trim();
}

/** "Baddi_Barotiwala_L (Himachal Pradesh)" to its town and state. */
export function readHub(text: string | null): { city: string | null; state: string | null } {
  if (!text) return { city: null, state: null };
  const state = text.match(/\(([^)]+)\)\s*$/)?.[1]?.trim() ?? null;
  const head = text.replace(/\([^)]*\)\s*$/, "").split("_")[0]?.trim();
  return { city: head ? titleCase(head) : null, state };
}

function place(city: string | null, state: string | null, pin: string | null): string | null {
  const parts = [city, state].filter(Boolean).join(", ");
  if (!parts) return pin;
  return pin ? `${parts} ${pin}` : parts;
}

function money(n: number): string {
  return `Rs. ${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** What one markup rule adds to one cost. Rounded to the paisa per charge. */
export function applyMargin(cost: number, rule: MarginRule | undefined): number {
  if (!rule || cost <= 0 || !(rule.value > 0)) return 0;
  return rule.kind === "FLAT" ? round2(rule.value) : round2((cost * rule.value) / 100);
}

// ---------------------------------------------------------------------------
// The derivation
// ---------------------------------------------------------------------------

export function deriveImport(input: DeriveInput): DerivedBatch {
  const now = input.now ?? new Date();
  const blockers: string[] = [];

  // Column setup problems are the admin's to fix, and every row depends on them.
  for (const column of input.columns) {
    const check = importColumnSchema.safeParse(column);
    if (!check.success) blockers.push(check.error.issues[0]!.message);
  }

  const byRole = (role: ImportColumnConfig["role"]) =>
    input.columns.filter((c) => c.role === role);
  const chargeColumns = byRole("charge");
  const unbilledColumns = byRole("unbilled");
  const undecidedColumns = byRole("undecided");
  const detailColumns = byRole("detail");
  const vendorTotalColumn = byRole("vendorTotal")[0] ?? null;
  const fieldHeader = new Map<ImportField, string>();
  for (const c of byRole("field")) {
    if (c.field && !fieldHeader.has(c.field)) fieldHeader.set(c.field, c.header);
  }
  const keyColumn =
    input.columns.find((c) => headerKey(c.header) === headerKey(input.keyHeader))?.header ??
    input.keyHeader;

  // ── assignments ───────────────────────────────────────────────────────────
  const sheetRows = new Set(input.rows.map((r) => r.sheetRow));
  const sorted = [...input.assignments].sort((a, b) => a.fromRow - b.fromRow);
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i]!;
    const next = sorted[i + 1];
    if (next && next.fromRow <= a.toRow) {
      blockers.push(
        `Rows ${a.fromRow} to ${a.toRow} and ${next.fromRow} to ${next.toRow} overlap. Each row can go to one customer only.`,
      );
    }
    if (a.toRow < a.fromRow) {
      blockers.push(`The range from row ${a.fromRow} to row ${a.toRow} ends before it starts.`);
    }
    const party = input.parties[a.billingPartyId];
    if (!a.billingPartyId) {
      blockers.push(`Choose who rows ${a.fromRow} to ${a.toRow} are billed to.`);
    } else if (!party || party.deleted) {
      blockers.push(
        `The customer for rows ${a.fromRow} to ${a.toRow} (${a.partyName}) no longer exists. Pick another.`,
      );
    }
    let covers = false;
    for (let r = a.fromRow; r <= a.toRow && !covers; r++) covers = sheetRows.has(r);
    if (!covers) {
      blockers.push(`Rows ${a.fromRow} to ${a.toRow} contain no shipments.`);
    }
  }
  const assignmentFor = (sheetRow: number) =>
    sorted.find((a) => sheetRow >= a.fromRow && sheetRow <= a.toRow) ?? null;

  const excluded = new Set(input.excludedRows);

  // ── keys repeated inside the file ────────────────────────────────────────
  const keyCount = new Map<string, number[]>();
  const awbCount = new Map<string, number[]>();
  for (const r of input.rows) {
    const key = readText(r.raw[keyColumn]);
    if (key) keyCount.set(key, [...(keyCount.get(key) ?? []), r.sheetRow]);
    const awbHeader = fieldHeader.get("awb");
    const awb = awbHeader ? readText(r.raw[awbHeader]) : null;
    if (awb) awbCount.set(awb, [...(awbCount.get(awb) ?? []), r.sheetRow]);
  }

  const undecidedWithValues = new Set<string>();
  const rows: DerivedRow[] = [];

  for (const r of input.rows) {
    const errors: string[] = [];
    const warnings: string[] = [];
    const raw = r.raw;
    const damaged = new Set(
      typeof raw[DAMAGED_FLAG_KEY] === "string"
        ? (raw[DAMAGED_FLAG_KEY] as string).split("\n")
        : [],
    );
    const isExcluded = excluded.has(r.sheetRow);

    const key = readText(raw[keyColumn]);
    if (!key) errors.push(`No ${keyColumn}.`);
    const sameKey = key ? keyCount.get(key) ?? [] : [];
    if (sameKey.length > 1) {
      errors.push(
        `${keyColumn} ${key} is on rows ${sameKey.join(", ")}. A shipment can only be billed once.`,
      );
    }
    if (key && input.alreadyBilled[key]) {
      errors.push(`${keyColumn} ${key} was already billed on ${input.alreadyBilled[key]}.`);
    }

    const f = (name: ImportField) => {
      const header = fieldHeader.get(name);
      return header ? raw[header] : undefined;
    };

    // ── shipment facts ──────────────────────────────────────────────────────
    let awb = readText(f("awb"));
    const awbHeader = fieldHeader.get("awb");
    if (awb && awbHeader && damaged.has(awbHeader)) {
      warnings.push(
        `The waybill number was rounded by Excel before the file reached us (${awb}). It is left off the invoice. Ask the vendor to format that column as text.`,
      );
      awb = null;
    } else if (awb && (awbCount.get(awb)?.length ?? 0) > 1) {
      warnings.push(`Waybill ${awb} appears on more than one row. It is left off the invoice.`);
      awb = null;
    }

    const originHub = readHub(readText(f("originHub")));
    const destinationHub = readHub(readText(f("destinationHub")));
    const originCityRaw = readText(f("originCity"));
    const destinationCityRaw = readText(f("destinationCity"));
    const originCity = originCityRaw ? titleCase(originCityRaw) : originHub.city;
    const destinationCity = destinationCityRaw ? titleCase(destinationCityRaw) : destinationHub.city;
    const originPin = readText(f("originPin"));
    const destinationPin = readText(f("destinationPin"));

    const pickupCell = f("pickupDate");
    const pickupDate = readDate(pickupCell);
    if (pickupCell !== undefined && pickupCell !== null && !pickupDate) {
      warnings.push(`The pickup date "${String(pickupCell)}" could not be read and is left off.`);
    }

    const piecesRaw = readNumber(f("pieces"));
    const shipment: DerivedShipment = {
      awb,
      orderId: readText(f("orderId")),
      consignee: cleanPartyName(readText(f("consignee"))),
      shipper: cleanPartyName(readText(f("shipper"))),
      pickupDate,
      bookingDate: readDate(f("bookingDate")),
      pieces: piecesRaw !== null && piecesRaw > 0 ? Math.round(piecesRaw) : null,
      chargeableWeightKg: readNumber(f("chargeableWeight")),
      grossWeightKg: readNumber(f("grossWeight")),
      goods: readText(f("goods")),
      origin: place(originCity, originHub.state, originPin),
      originCity,
      originState: originHub.state,
      originPin,
      destination: place(destinationCity, destinationHub.state, destinationPin),
      destinationCity,
      destinationState: destinationHub.state,
      destinationPin,
      shipperInvoiceNo: readText(f("shipperInvoiceNo")),
      serviceType: readText(f("serviceType")),
    };

    // ── printed details ────────────────────────────────────────────────────
    const details: Array<{ label: string; value: string }> = [];
    for (const c of detailColumns) {
      if (headerKey(c.header) === headerKey(keyColumn) && key) {
        details.push({ label: c.label!.trim(), value: key });
        continue;
      }
      const value = formatDetail(raw[c.header], c.label ?? c.header);
      if (value) details.push({ label: c.label!.trim(), value });
    }
    if (details.length > IMPORT_MAX_DETAILS) {
      warnings.push(
        `Only the first ${IMPORT_MAX_DETAILS} extra details fit on the invoice. Set some columns to "Don't use".`,
      );
      details.length = IMPORT_MAX_DETAILS;
    }

    // ── charges ─────────────────────────────────────────────────────────────
    const assignment = assignmentFor(r.sheetRow);
    const rules = new Map(
      (assignment?.margins ?? []).map((m) => [headerKey(m.header), m]),
    );

    const lines = new Map<string, DerivedCharge>();
    let vendorSum = 0;
    for (const c of chargeColumns) {
      const cost = readMoney(raw[c.header]);
      if (Number.isNaN(cost)) {
        errors.push(`"${c.header}" is "${String(raw[c.header])}", which is not an amount.`);
        continue;
      }
      if (cost < 0) {
        errors.push(`"${c.header}" is negative (${cost}). Credits are raised as a credit note, not on an import.`);
        continue;
      }
      vendorSum += cost;
      if (cost === 0) continue;
      const margin = applyMargin(cost, rules.get(headerKey(c.header)));
      const label = c.label!.trim();
      const lk = label.toLowerCase();
      const line = lines.get(lk) ?? { label, headers: [], cost: 0, margin: 0, amount: 0 };
      line.headers.push(c.header);
      line.cost = round2(line.cost + cost);
      line.margin = round2(line.margin + margin);
      line.amount = round2(line.cost + line.margin);
      lines.set(lk, line);
    }
    for (const c of [...unbilledColumns, ...undecidedColumns]) {
      const value = readMoney(raw[c.header]);
      if (c.role === "undecided" && raw[c.header] !== null && raw[c.header] !== "" && value !== 0) {
        if (!isExcluded) undecidedWithValues.add(c.header);
      }
      if (Number.isFinite(value) && (isMoneyRole(c.role) || typeof raw[c.header] === "number")) {
        vendorSum += value;
      }
    }

    const charges = [...lines.values()];
    const cost = round2(charges.reduce((s, c) => s + c.cost, 0));
    const margin = round2(charges.reduce((s, c) => s + c.margin, 0));
    const taxable = round2(charges.reduce((s, c) => s + c.amount, 0));
    const gst = round2(
      charges.reduce((s, c) => s + round2((c.amount * IMPORT_GST_PERCENT) / 100), 0),
    );
    if (charges.length === 0 && errors.length === 0) {
      errors.push("Nothing to bill: every charge on this row is zero.");
    }

    // ── does the vendor's own total agree with its columns? ────────────────
    let vendorTotal: number | null = null;
    if (vendorTotalColumn) {
      const v = readMoney(raw[vendorTotalColumn.header]);
      if (Number.isFinite(v)) {
        vendorTotal = round2(v);
        const diff = round2(vendorTotal - round2(vendorSum));
        if (Math.abs(diff) >= 0.05) {
          warnings.push(
            `The vendor's ${vendorTotalColumn.header} is ${money(vendorTotal)} but its charge columns add to ${money(round2(vendorSum))} (${diff > 0 ? "over" : "under"} by ${money(Math.abs(diff))}). Your invoice uses the columns.`,
          );
        }
      }
    }

    const party = assignment ? input.parties[assignment.billingPartyId] : undefined;
    if (!isExcluded && !assignment) errors.push("No customer is chosen for this row.");

    rows.push({
      sheetRow: r.sheetRow,
      key,
      excluded: isExcluded,
      assignmentId: assignment?.id ?? null,
      billingPartyId: assignment?.billingPartyId ?? null,
      partyName: party?.legalName ?? assignment?.partyName ?? null,
      shipment,
      details,
      charges,
      cost,
      margin,
      taxable,
      gst,
      total: round2(taxable + gst),
      vendorTotal,
      errors,
      warnings,
    });
  }

  // ── batch totals and blockers ─────────────────────────────────────────────
  const included = rows.filter((r) => !r.excluded);
  const withErrors = included.filter((r) => r.errors.length > 0);
  const unassigned = included.filter((r) => !r.assignmentId).length;
  const sum = (pick: (r: DerivedRow) => number) =>
    round2(included.reduce((s, r) => s + pick(r), 0));

  if (undecidedWithValues.size > 0) {
    blockers.push(
      `Decide what to do with ${[...undecidedWithValues].map((h) => `"${h}"`).join(", ")} before issuing.`,
    );
  }
  if (included.length === 0) blockers.push("Every row is left out, so there is nothing to issue.");
  if (unassigned > 0) {
    blockers.push(
      `${unassigned} ${unassigned === 1 ? "row has" : "rows have"} no customer. Add a range for ${unassigned === 1 ? "it" : "them"} or leave ${unassigned === 1 ? "it" : "them"} out.`,
    );
  }
  const otherErrors = withErrors.filter((r) => r.assignmentId).length;
  if (otherErrors > 0) {
    blockers.push(
      `${otherErrors} ${otherErrors === 1 ? "row has a problem" : "rows have problems"}. Fix the file and upload it again, or leave ${otherErrors === 1 ? "it" : "them"} out.`,
    );
  }

  if (!input.issueDate) {
    blockers.push("Choose the invoice date.");
  } else {
    const d = new Date(input.issueDate);
    if (Number.isNaN(d.getTime())) blockers.push("The invoice date is not a valid date.");
    else if (d.getTime() > now.getTime() + 36 * 3_600_000) {
      blockers.push("The invoice date cannot be in the future.");
    }
  }

  return {
    rows,
    blockers,
    counts: {
      total: rows.length,
      included: included.length,
      excluded: rows.length - included.length,
      unassigned,
      withErrors: withErrors.length,
      withWarnings: included.filter((r) => r.warnings.length > 0).length,
    },
    totals: {
      cost: sum((r) => r.cost),
      margin: sum((r) => r.margin),
      taxable: sum((r) => r.taxable),
      gst: sum((r) => r.gst),
      total: sum((r) => r.total),
    },
    undecidedWithValues: [...undecidedWithValues],
    ready: blockers.length === 0,
  };
}

/**
 * A detail's printed value. Dates print short, money columns print as rupees,
 * and a zero amount prints nothing: "COD amount Rs. 0.00" on a prepaid
 * shipment is noise.
 */
function formatDetail(cell: ImportCell | undefined, label: string): string | null {
  if (cell === null || cell === undefined || cell === "") return null;
  if (typeof cell === "string") {
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(cell)) {
      const iso = readDate(cell);
      return iso ? shortIstDate(iso) : cell;
    }
    return cell.slice(0, 200);
  }
  if (/value|amount|amt|charge|cost|price/i.test(label)) {
    return cell === 0 ? null : money(cell);
  }
  return Number.isInteger(cell) ? String(cell) : String(round2(cell));
}
