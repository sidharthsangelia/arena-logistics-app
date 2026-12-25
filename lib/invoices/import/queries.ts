/**
 * lib/invoices/import/queries.ts
 *
 * Reads behind bulk invoice import. Admin-only callers; nothing here checks
 * the caller, so every entry point (page, action, route) must.
 */

import "server-only";

import {
  InvoiceImportStatus,
  type InvoiceImportPdfStatus,
} from "@/generated/prisma";
import { prisma } from "@/utils/db";

import { formatInvoiceNumber, prefixFor } from "../tax/numbering";

import {
  BUILT_IN_PROFILES,
  resolveColumns,
  type ImportAssignment,
  type ImportCell,
  type ImportColumnConfig,
  type ImportParseNote,
  type ImportPartyInfo,
  type ImportRawRow,
  type MarginRule,
} from "./config";

/** Create the profiles the app ships with, once. Never overwrites edits. */
export async function ensureBuiltInProfiles(): Promise<void> {
  const existing = await prisma.invoiceImportProfile.findMany({
    where: { name: { in: BUILT_IN_PROFILES.map((p) => p.name) } },
    select: { name: true },
  });
  const have = new Set(existing.map((p) => p.name));
  for (const p of BUILT_IN_PROFILES) {
    if (have.has(p.name)) continue;
    await prisma.invoiceImportProfile
      .create({
        data: {
          name: p.name,
          keyHeader: p.keyHeader,
          columns: p.columns as unknown as object,
        },
      })
      // Two first uploads racing: the unique name means one wins, which is fine.
      .catch(() => undefined);
  }
}

export interface ImportProfileOption {
  id: string;
  name: string;
  keyHeader: string;
  columns: ImportColumnConfig[];
}

export async function listImportProfiles(): Promise<ImportProfileOption[]> {
  await ensureBuiltInProfiles();
  const rows = await prisma.invoiceImportProfile.findMany({ orderBy: { name: "asc" } });
  return rows.map((p) => ({
    id: p.id,
    name: p.name,
    keyHeader: p.keyHeader,
    columns: readColumns(p.columns),
  }));
}

export function readColumns(value: unknown): ImportColumnConfig[] {
  return Array.isArray(value) ? (value as ImportColumnConfig[]) : [];
}

export function readAssignments(value: unknown): ImportAssignment[] {
  return Array.isArray(value) ? (value as ImportAssignment[]) : [];
}

export function readNumbers(value: unknown): number[] {
  return Array.isArray(value) ? value.filter((n): n is number => Number.isInteger(n)) : [];
}

// ---------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------

export interface ImportBatchListItem {
  id: string;
  fileName: string;
  profileName: string;
  status: InvoiceImportStatus;
  rowCount: number;
  issuedCount: number;
  issuedTotal: number;
  firstNumber: string | null;
  lastNumber: string | null;
  createdAt: string;
  createdByName: string | null;
  issuedAt: string | null;
}

export async function listImportBatches(limit = 50): Promise<ImportBatchListItem[]> {
  const rows = await prisma.invoiceImportBatch.findMany({
    where: { status: { not: InvoiceImportStatus.DISCARDED } },
    orderBy: { createdAt: "desc" },
    take: limit,
    select: {
      id: true,
      fileName: true,
      status: true,
      rowCount: true,
      issuedCount: true,
      issuedTotal: true,
      createdAt: true,
      createdByName: true,
      issuedAt: true,
      profile: { select: { name: true } },
      invoices: {
        where: { importSequence: { not: null } },
        orderBy: { importSequence: "asc" },
        select: { invoiceNumber: true },
        take: 1,
      },
    },
  });

  // The last number is a second cheap lookup per issued batch rather than a
  // second ordered relation on every row.
  const lasts = await Promise.all(
    rows.map((r) =>
      r.issuedCount > 0
        ? prisma.manualInvoice.findFirst({
            where: { importBatchId: r.id },
            orderBy: { importSequence: "desc" },
            select: { invoiceNumber: true },
          })
        : Promise.resolve(null),
    ),
  );

  return rows.map((r, i) => ({
    id: r.id,
    fileName: r.fileName,
    profileName: r.profile.name,
    status: r.status,
    rowCount: r.rowCount,
    issuedCount: r.issuedCount,
    issuedTotal: r.issuedTotal.toNumber(),
    firstNumber: r.invoices[0]?.invoiceNumber ?? null,
    lastNumber: lasts[i]?.invoiceNumber ?? null,
    createdAt: r.createdAt.toISOString(),
    createdByName: r.createdByName,
    issuedAt: r.issuedAt?.toISOString() ?? null,
  }));
}

// ---------------------------------------------------------------------------
// One batch, for review
// ---------------------------------------------------------------------------

export interface ImportBatchReview {
  id: string;
  status: InvoiceImportStatus;
  fileName: string;
  sheetName: string;
  createdAt: string;
  createdByName: string | null;
  profile: { id: string; name: string; keyHeader: string; lastMarginRules: MarginRule[] };
  headers: string[];
  columns: ImportColumnConfig[];
  rows: ImportRawRow[];
  parseNotes: ImportParseNote[];
  assignments: ImportAssignment[];
  excludedRows: number[];
  issueDate: string | null;
  paymentTerms: string | null;
  parties: Record<string, ImportPartyInfo>;
  alreadyBilled: Record<string, string>;
  reserved: { firstNumber: string; lastNumber: string; count: number } | null;
  error: string | null;
  issued: {
    count: number;
    total: number;
    cost: number;
    margin: number;
    issuedAt: string | null;
    issuedByName: string | null;
  };
  pdf: ImportPdfProgress;
}

export interface ImportPdfProgress {
  status: InvoiceImportPdfStatus;
  from: number | null;
  to: number | null;
  total: number;
  done: number;
  failed: number;
  error: string | null;
  runAt: string | null;
}

export async function getImportBatchReview(id: string): Promise<ImportBatchReview | null> {
  const batch = await prisma.invoiceImportBatch.findUnique({
    where: { id },
    include: {
      profile: true,
      rows: { orderBy: { sheetRow: "asc" }, select: { sheetRow: true, raw: true } },
    },
  });
  if (!batch || batch.status === InvoiceImportStatus.DISCARDED) return null;

  const headers = Array.isArray(batch.headers) ? (batch.headers as string[]) : [];
  const rows: ImportRawRow[] = batch.rows.map((r) => ({
    sheetRow: r.sheetRow,
    raw: (r.raw ?? {}) as Record<string, ImportCell>,
  }));

  const issued =
    batch.status === InvoiceImportStatus.ISSUED && batch.issuedColumns
      ? readColumns(batch.issuedColumns)
      : null;
  const columns = issued ?? resolveColumns(headers, readColumns(batch.profile.columns), firstValues(rows, headers));

  const assignments = readAssignments(batch.assignments);
  const partyIds = [...new Set(assignments.map((a) => a.billingPartyId))];
  const partyRows = partyIds.length
    ? await prisma.billingParty.findMany({
        where: { id: { in: partyIds } },
        select: { id: true, legalName: true, gstin: true, stateCode: true, deletedAt: true },
      })
    : [];
  const parties: Record<string, ImportPartyInfo> = {};
  for (const p of partyRows) {
    parties[p.id] = {
      id: p.id,
      legalName: p.legalName,
      gstin: p.gstin,
      stateCode: p.stateCode,
      deleted: p.deletedAt !== null,
    };
  }

  const alreadyBilled =
    batch.status === InvoiceImportStatus.ISSUED
      ? {}
      : await alreadyBilledFor(
          batch.profileId,
          rows.map((r) => keyOf(r, batch.profile.keyHeader)).filter((k): k is string => !!k),
        );

  const reserved =
    batch.firstSequence && batch.lastSequence && batch.issueDate
      ? {
          firstNumber: formatInvoiceNumber(prefixFor(false), batch.issueDate, batch.firstSequence),
          lastNumber: formatInvoiceNumber(prefixFor(false), batch.issueDate, batch.lastSequence),
          count: batch.lastSequence - batch.firstSequence + 1,
        }
      : null;

  return {
    id: batch.id,
    status: batch.status,
    fileName: batch.fileName,
    sheetName: batch.sheetName,
    createdAt: batch.createdAt.toISOString(),
    createdByName: batch.createdByName,
    profile: {
      id: batch.profile.id,
      name: batch.profile.name,
      keyHeader: batch.profile.keyHeader,
      lastMarginRules: Array.isArray(batch.profile.lastMarginRules)
        ? (batch.profile.lastMarginRules as unknown as MarginRule[])
        : [],
    },
    headers,
    columns,
    rows,
    parseNotes: Array.isArray(batch.parseNotes)
      ? (batch.parseNotes as unknown as ImportParseNote[])
      : [],
    assignments,
    excludedRows: readNumbers(batch.excludedRows),
    issueDate: batch.issueDate?.toISOString() ?? null,
    paymentTerms: batch.paymentTerms,
    parties,
    alreadyBilled,
    reserved,
    error: batch.error,
    issued: {
      count: batch.issuedCount,
      total: batch.issuedTotal.toNumber(),
      cost: batch.costTotal.toNumber(),
      margin: batch.marginTotal.toNumber(),
      issuedAt: batch.issuedAt?.toISOString() ?? null,
      issuedByName: batch.issuedByName,
    },
    pdf: pdfProgressOf(batch),
  };
}

export function pdfProgressOf(batch: {
  pdfStatus: InvoiceImportPdfStatus;
  pdfFrom: number | null;
  pdfTo: number | null;
  pdfTotal: number;
  pdfDone: number;
  pdfFailed: number;
  pdfError: string | null;
  pdfRunAt: Date | null;
}): ImportPdfProgress {
  return {
    status: batch.pdfStatus,
    from: batch.pdfFrom,
    to: batch.pdfTo,
    total: batch.pdfTotal,
    done: batch.pdfDone,
    failed: batch.pdfFailed,
    error: batch.pdfError,
    runAt: batch.pdfRunAt?.toISOString() ?? null,
  };
}

/** The first non-empty value of each column, to guess a new column from. */
export function firstValues(rows: ImportRawRow[], headers: string[]): Record<string, ImportCell> {
  const out: Record<string, ImportCell> = {};
  for (const h of headers) {
    const hit = rows.find((r) => r.raw[h] !== null && r.raw[h] !== undefined && r.raw[h] !== "");
    out[h] = hit ? hit.raw[h]! : null;
  }
  return out;
}

export function keyOf(row: ImportRawRow, keyHeader: string): string | null {
  const v = row.raw[keyHeader];
  if (v === null || v === undefined || v === "") return null;
  return typeof v === "number" ? String(v) : v.trim();
}

/** Keys from this vendor already billed by an earlier batch, to the invoice number. */
export async function alreadyBilledFor(
  profileId: string,
  keys: string[],
): Promise<Record<string, string>> {
  if (keys.length === 0) return {};
  const hits = await prisma.invoiceImportShipment.findMany({
    where: { profileId, shipmentKey: { in: keys } },
    select: { shipmentKey: true, invoiceId: true },
  });
  if (hits.length === 0) return {};
  const invoices = await prisma.manualInvoice.findMany({
    where: { id: { in: hits.map((h) => h.invoiceId) } },
    select: { id: true, invoiceNumber: true },
  });
  const number = new Map(invoices.map((i) => [i.id, i.invoiceNumber ?? "an earlier invoice"]));
  return Object.fromEntries(
    hits.map((h) => [h.shipmentKey, number.get(h.invoiceId) ?? "an earlier invoice"]),
  );
}

// ---------------------------------------------------------------------------
// Issued invoices of a batch
// ---------------------------------------------------------------------------

export interface ImportedInvoiceRow {
  id: string;
  invoiceNumber: string;
  sequence: number;
  sheetRow: number | null;
  partyName: string;
  consignee: string | null;
  total: number;
  status: string;
  hasPdf: boolean;
}

export async function listBatchInvoices(batchId: string): Promise<ImportedInvoiceRow[]> {
  const rows = await prisma.manualInvoice.findMany({
    where: { importBatchId: batchId },
    orderBy: { importSequence: "asc" },
    select: {
      id: true,
      invoiceNumber: true,
      importSequence: true,
      importSheetRow: true,
      total: true,
      status: true,
      fileUrl: true,
      billingParty: { select: { legalName: true } },
      consignments: { select: { consigneeName: true }, take: 1, orderBy: { sortOrder: "asc" } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    invoiceNumber: r.invoiceNumber ?? "",
    sequence: r.importSequence ?? 0,
    sheetRow: r.importSheetRow,
    partyName: r.billingParty.legalName,
    consignee: r.consignments[0]?.consigneeName ?? null,
    total: r.total.toNumber(),
    status: r.status,
    hasPdf: !!r.fileUrl,
  }));
}
