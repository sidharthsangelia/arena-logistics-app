/**
 * lib/ledger/vendorBills/sheet.server.ts
 *
 * Reads a vendor's Excel or CSV statement into bill lines, with the column
 * mapping saved on the vendor (or a best guess the first time). Reuses the
 * bulk import's workbook reader, which already copes with title rows,
 * formulas and repeated headers.
 */

import "server-only";

import { prisma } from "@/utils/db";
import { ImportParseError, parseImportWorkbook } from "@/lib/invoices/import/parse";

import { guessSheetMapping, linesFromSheet, type ReadLine, type SheetMapping } from "./rules";

export class SheetMappingNeeded extends Error {
  constructor(public readonly headers: string[]) {
    super("Pick which columns hold the AWB and the amounts.");
    this.name = "SheetMappingNeeded";
  }
}

export function isSheetMapping(v: unknown): v is SheetMapping {
  const m = v as SheetMapping | null;
  return Boolean(m && typeof m.awb === "string" && typeof m.taxable === "string" && Array.isArray(m.gst));
}

export async function readSheetLines(
  bytes: Uint8Array,
  fileName: string,
  mapping: SheetMapping | null,
): Promise<{ lines: ReadLine[]; errors: string[]; mapping: SheetMapping; headers: string[] }> {
  const sheet = await parseImportWorkbook(bytes, fileName, null);
  const m = mapping && sheet.headers.includes(mapping.awb) ? mapping : guessSheetMapping(sheet.headers);
  if (!m) throw new SheetMappingNeeded(sheet.headers);
  const parsed = await parseImportWorkbook(bytes, fileName, m.awb);
  // A bulk invoice import files each shipment under its own key column (LRN
  // for Delipack). Carry that along so off-platform lines can be matched.
  const profiles = await prisma.invoiceImportProfile.findMany({ select: { keyHeader: true } });
  const alt = [...new Set(profiles.map((p) => p.keyHeader))].filter((h) => h !== m.awb && sheet.headers.includes(h));
  const { lines, errors } = linesFromSheet(parsed.rows, m, alt);
  return { lines, errors, mapping: m, headers: sheet.headers };
}

export { ImportParseError };
