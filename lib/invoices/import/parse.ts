/**
 * lib/invoices/import/parse.ts
 *
 * Reads a vendor's spreadsheet into plain rows.
 *
 * The file comes from outside Arena, so it is read defensively: exceljs (never
 * the `xlsx` package, whose 0.18 line has known prototype pollution and ReDoS
 * bugs), formulas are never evaluated (the value Excel saved is used), and size
 * and row count are capped before anything is stored.
 *
 * Everything the reader skips or repairs is reported as a note. The review
 * screen shows them, so a dropped row is never silent.
 */

import "server-only";

import { createHash } from "node:crypto";

import ExcelJS from "exceljs";

import {
  DAMAGED_FLAG_KEY,
  IMPORT_MAX_FILE_BYTES,
  IMPORT_MAX_ROWS,
  headerKey,
  type ImportCell,
  type ImportParseNote,
  type ImportRawRow,
} from "./config";

export class ImportParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportParseError";
  }
}

export interface ParsedSheet {
  sheetName: string;
  headers: string[];
  rows: ImportRawRow[];
  notes: ImportParseNote[];
  fileHash: string;
}

/** Rows above the header that a vendor's sheet may carry (a title, a date). */
const HEADER_SEARCH_ROWS = 10;

export function hashFile(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Read the workbook and return the sheet that looks most like a shipment list.
 *
 * `keyHeader` is the vendor's identifying column when the vendor is known. Rows
 * without a value there are not shipments (a totals row, a blank line at the
 * end) and are skipped with a note.
 */
export async function parseImportWorkbook(
  bytes: Uint8Array,
  fileName: string,
  keyHeader: string | null,
): Promise<ParsedSheet> {
  if (bytes.byteLength === 0) throw new ImportParseError("The file is empty.");
  if (bytes.byteLength > IMPORT_MAX_FILE_BYTES) {
    throw new ImportParseError(
      `The file is ${(bytes.byteLength / 1024 / 1024).toFixed(1)} MB. The limit is ${IMPORT_MAX_FILE_BYTES / 1024 / 1024} MB; split it into two files.`,
    );
  }

  const workbook = new ExcelJS.Workbook();
  const lower = fileName.toLowerCase();
  try {
    if (lower.endsWith(".csv")) {
      const { Readable } = await import("node:stream");
      await workbook.csv.read(Readable.from(Buffer.from(bytes)));
    } else if (lower.endsWith(".xlsx")) {
      await workbook.xlsx.load(Buffer.from(bytes) as unknown as ArrayBuffer);
    } else {
      throw new ImportParseError(
        "Upload an .xlsx or .csv file. Older .xls files need to be saved as .xlsx first.",
      );
    }
  } catch (error) {
    if (error instanceof ImportParseError) throw error;
    throw new ImportParseError(
      "That file could not be read as a spreadsheet. Open it in Excel, save it as .xlsx and try again.",
    );
  }

  const candidates = workbook.worksheets
    .filter((ws) => ws.state !== "hidden" && ws.state !== "veryHidden")
    .map((ws) => ({ ws, header: findHeaderRow(ws) }))
    .filter((c) => c.header !== null)
    .sort((a, b) => b.ws.rowCount - a.ws.rowCount);

  const chosen = candidates[0];
  if (!chosen || !chosen.header) {
    throw new ImportParseError(
      "No header row was found. The first rows of the sheet should hold the column names.",
    );
  }

  const { ws } = chosen;
  const { rowNumber: headerRow, headers: headerCells } = chosen.header;
  const notes: ImportParseNote[] = [];

  // Column index to a unique header. A repeated header would make one column
  // silently overwrite the other, so the second gets a suffix and a note.
  const headers: string[] = [];
  const columnHeader = new Map<number, string>();
  const seen = new Map<string, number>();
  for (const [col, text] of headerCells) {
    const count = (seen.get(headerKey(text)) ?? 0) + 1;
    seen.set(headerKey(text), count);
    const unique = count > 1 ? `${text} (${count})` : text;
    if (count > 1) {
      notes.push({
        sheetRow: headerRow,
        message: `The column "${text}" appears more than once. The repeat is read as "${unique}".`,
      });
    }
    headers.push(unique);
    columnHeader.set(col, unique);
  }

  const keyCol = keyHeader
    ? headers.find((h) => headerKey(h) === headerKey(keyHeader)) ?? null
    : null;
  if (keyHeader && !keyCol) {
    throw new ImportParseError(
      `This file has no "${keyHeader}" column, which is how this vendor's shipments are told apart. Check you picked the right vendor, or ask them to keep the column in.`,
    );
  }

  const rows: ImportRawRow[] = [];
  for (let r = headerRow + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const raw: Record<string, ImportCell> = {};
    const damaged: string[] = [];
    let filled = 0;

    for (const [col, header] of columnHeader) {
      const read = readCell(row.getCell(col));
      raw[header] = read.value;
      if (read.value !== null && read.value !== "") filled++;
      if (read.damaged) damaged.push(header);
    }

    if (filled === 0) continue;

    if (keyCol && (raw[keyCol] === null || raw[keyCol] === "")) {
      const words = Object.values(raw)
        .filter((v): v is string => typeof v === "string")
        .join(" ")
        .trim();
      notes.push({
        sheetRow: r,
        message: /total/i.test(words)
          ? `Row ${r} skipped: it is a totals row.`
          : `Row ${r} skipped: it has no ${keyCol}, so it cannot be identified as a shipment.`,
      });
      continue;
    }

    if (damaged.length > 0) raw[DAMAGED_FLAG_KEY] = damaged.join("\n");
    rows.push({ sheetRow: r, raw });

    if (rows.length > IMPORT_MAX_ROWS) {
      throw new ImportParseError(
        `The file has more than ${IMPORT_MAX_ROWS} shipments. Split it into smaller files.`,
      );
    }
  }

  if (rows.length === 0) {
    throw new ImportParseError("The sheet has a header row but no shipments under it.");
  }

  return { sheetName: ws.name, headers, rows, notes, fileHash: hashFile(bytes) };
}

/**
 * The header is the first row in the top few that is mostly text. A title row
 * above it ("Bill summary November") has one or two cells and loses.
 */
function findHeaderRow(
  ws: ExcelJS.Worksheet,
): { rowNumber: number; headers: Array<[number, string]> } | null {
  let best: { rowNumber: number; headers: Array<[number, string]> } | null = null;
  const last = Math.min(ws.rowCount, HEADER_SEARCH_ROWS);
  for (let r = 1; r <= last; r++) {
    const cells: Array<[number, string]> = [];
    ws.getRow(r).eachCell({ includeEmpty: false }, (cell, col) => {
      const { value } = readCell(cell);
      if (typeof value === "string" && value.trim() && Number.isNaN(Number(value))) {
        cells.push([col, value.trim().replace(/\s+/g, " ")]);
      }
    });
    if (cells.length >= 3 && (!best || cells.length > best.headers.length)) {
      best = { rowNumber: r, headers: cells };
    }
  }
  return best;
}

/**
 * One cell to a stored value.
 *
 * - Formulas give their saved result; an error result gives null.
 * - Dates become wall-clock text. exceljs reads an Excel date as if it were
 *   UTC, which is the time the sheet DISPLAYS, so the UTC parts are what the
 *   vendor meant. derive.ts reads them back as India time.
 * - Whole numbers of 12 or more digits ending in six or more zeros are what
 *   Excel leaves of a long waybill number shown in scientific notation. The
 *   digits are gone, so the cell is flagged rather than trusted.
 */
export function readCell(cell: ExcelJS.Cell): { value: ImportCell; damaged: boolean } {
  let v: unknown = cell.value;

  if (v && typeof v === "object" && !(v instanceof Date)) {
    const o = v as Record<string, unknown>;
    if ("result" in o || "formula" in o || "sharedFormula" in o) {
      v = o.result ?? null;
      if (v && typeof v === "object" && "error" in (v as object)) v = null;
    } else if (Array.isArray(o.richText)) {
      v = (o.richText as Array<{ text: string }>).map((t) => t.text).join("");
    } else if ("text" in o && "hyperlink" in o) {
      v = o.text;
    } else if ("error" in o) {
      v = null;
    } else {
      v = String(v);
    }
  }

  if (v === null || v === undefined) return { value: null, damaged: false };

  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return { value: null, damaged: false };
    return { value: v.toISOString().slice(0, 19), damaged: false };
  }

  if (typeof v === "number") {
    if (!Number.isFinite(v)) return { value: null, damaged: false };
    const damaged =
      Number.isInteger(v) &&
      Math.abs(v) >= 1e11 &&
      (!Number.isSafeInteger(v) || /0{6,}$/.test(String(v)));
    return { value: v, damaged };
  }

  if (typeof v === "boolean") return { value: v ? "Yes" : "No", damaged: false };

  const text = String(v).replace(/\s+/g, " ").trim();
  return { value: text === "" ? null : text, damaged: /^\d(\.\d+)?e\+\d+$/i.test(text) };
}
