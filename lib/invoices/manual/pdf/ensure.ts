/**
 * lib/invoices/manual/pdf/ensure.ts
 *
 * Make an issued manual invoice's PDF the first time somebody needs it, then
 * keep it.
 *
 * Invoices issued one at a time are rendered at issue, as before. Invoices from
 * a bulk import are not: a batch can be a thousand invoices, most of which no
 * one will open this month, so they are issued as data and rendered on first
 * download. Once rendered the file is stored and served from storage forever
 * after, so a later template change still never restyles a document a customer
 * may already hold.
 *
 * The render reads the FROZEN snapshots written at issue (seller, buyer,
 * consignments, line items, totals), never the live issuer config or the
 * party's current address. Rendering in March must print what was issued in
 * December.
 */

import "server-only";

import { UTApi } from "uploadthing/server";

import { ManualInvoiceStatus, type Prisma } from "@/generated/prisma";
import { prisma } from "@/utils/db";

import { invoiceTermsFor } from "../../tax/config";
import { buildManualInvoiceDocument, manualInvoiceInclude } from "../build";
import type {
  ManualBuyerSnapshot,
  ManualConsignmentSnapshot,
  ManualInvoiceDocumentData,
  ManualSellerSnapshot,
} from "../types";
import type { ManualLineItem } from "../money";
import { renderManualInvoicePdf, uploadManualInvoicePdf } from "./render";

export interface StoredManualPdf {
  fileUrl: string;
  fileName: string;
  mimeType: string;
}

export class ManualPdfUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ManualPdfUnavailableError";
  }
}

/**
 * The stored PDF for an issued invoice, rendering and storing it first if it
 * has never been made. Safe to call concurrently: if two requests render at
 * once, the second to finish finds the column already set, discards its own
 * upload and returns the first.
 */
export async function ensureManualInvoicePdf(invoiceId: string): Promise<StoredManualPdf> {
  const invoice = await prisma.manualInvoice.findFirst({
    where: { id: invoiceId, deletedAt: null },
    include: manualInvoiceInclude,
  });
  if (!invoice) throw new ManualPdfUnavailableError("That invoice no longer exists.");
  if (invoice.fileUrl) {
    return {
      fileUrl: invoice.fileUrl,
      fileName: invoice.fileName ?? "invoice.pdf",
      mimeType: invoice.mimeType ?? "application/pdf",
    };
  }
  if (invoice.status === ManualInvoiceStatus.DRAFT || !invoice.invoiceNumber) {
    throw new ManualPdfUnavailableError("A draft has no PDF until it is issued.");
  }

  const data = documentFromIssued(invoice);
  const rendered = await renderManualInvoicePdf(data);
  const uploaded = await uploadManualInvoicePdf(rendered);

  const won = await prisma.manualInvoice.updateMany({
    where: { id: invoiceId, fileUrl: null },
    data: {
      fileUrl: uploaded.fileUrl,
      fileKey: uploaded.fileKey,
      fileName: uploaded.fileName,
      fileSize: uploaded.fileSize,
      mimeType: uploaded.mimeType,
    },
  });

  if (won.count === 0) {
    // Somebody else stored one first. Theirs is the record; ours is a spare.
    await new UTApi().deleteFiles(uploaded.fileKey).catch(() => undefined);
    const current = await prisma.manualInvoice.findUnique({
      where: { id: invoiceId },
      select: { fileUrl: true, fileName: true, mimeType: true },
    });
    if (!current?.fileUrl) throw new ManualPdfUnavailableError("The PDF could not be stored.");
    return {
      fileUrl: current.fileUrl,
      fileName: current.fileName ?? uploaded.fileName,
      mimeType: current.mimeType ?? "application/pdf",
    };
  }

  return { fileUrl: uploaded.fileUrl, fileName: uploaded.fileName, mimeType: uploaded.mimeType };
}

type IssuedInvoice = Prisma.ManualInvoiceGetPayload<{ include: typeof manualInvoiceInclude }>;

/**
 * The document as it was issued. The builder supplies the fields that were
 * never snapshotted (they are columns on the row and frozen with it), and the
 * snapshot columns then replace everything that could have drifted since.
 */
export function documentFromIssued(invoice: IssuedInvoice): ManualInvoiceDocumentData {
  const { data } = buildManualInvoiceDocument(invoice, {
    invoiceNumber: invoice.invoiceNumber!,
    cancelled: invoice.status === ManualInvoiceStatus.CANCELLED,
  });

  const seller = (invoice.sellerSnapshot as unknown as ManualSellerSnapshot | null) ?? data.seller;
  const num = (d: Prisma.Decimal) => d.toNumber();

  return {
    ...data,
    seller,
    buyer: (invoice.buyerSnapshot as unknown as ManualBuyerSnapshot | null) ?? data.buyer,
    consignments:
      (invoice.consignmentSnapshot as unknown as ManualConsignmentSnapshot[] | null) ??
      data.consignments,
    lineItems: (invoice.lineItems as unknown as ManualLineItem[] | null) ?? data.lineItems,
    placeOfSupplyCode: invoice.placeOfSupplyCode ?? data.placeOfSupplyCode,
    placeOfSupplyName: invoice.placeOfSupplyName ?? data.placeOfSupplyName,
    taxableValue: num(invoice.taxableValue),
    cgstAmount: num(invoice.cgstAmount),
    sgstAmount: num(invoice.sgstAmount),
    igstAmount: num(invoice.igstAmount),
    totalTax: num(invoice.totalTax),
    reimbursements: num(invoice.reimbursements),
    total: num(invoice.total),
    taxNote: invoice.taxNote ?? data.taxNote,
    // From the frozen tax heads, not the live seller state: the split printed
    // must be the split that was charged.
    isIntraState:
      num(invoice.igstAmount) > 0 ? false : num(invoice.cgstAmount) > 0 ? true : data.isIntraState,
    // Clause 1 names the payee, so it must come from the frozen seller.
    terms: invoice.termsOverride
      ? data.terms
      : invoiceTermsFor(invoice.mode, seller),
  };
}
