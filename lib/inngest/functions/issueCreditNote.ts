/**
 * lib/inngest/functions/issueCreditNote.ts
 *
 * Reverses a cancelled booking's tax invoice with a GST credit note.
 *
 * Ops moving a shipment to CANCELLED fires shipment/cancelled. This waits a
 * day first, because a cancel is sometimes a mis-click put right within the
 * hour, and a credit note, once numbered, can never be taken back. If the
 * booking is still cancelled after the wait and its invoice was issued, it:
 *
 *   1. copies the invoice's money, snapshots and lines onto a CREDIT_NOTE row
 *      that points back at it, dated today, with the next ARNCN number;
 *   2. marks the original invoice CANCELLED (its PDF and number stay);
 *   3. renders and uploads the credit note PDF.
 *
 * Money: the credit note row is stored with status CANCELLED as well, so the
 * invoice totals in the admin feed drop both documents rather than counting
 * the credit note as fresh revenue. The PDF is rendered without a status mark.
 * Cancelling does not refund the wallet today; the note says any refund is
 * credited separately.
 *
 * Behind INVOICE_CREDIT_NOTES_ENABLED. Safe to run twice: ShipmentInvoice is
 * unique on (shipmentId, docType), and steps memoise.
 */

import * as Sentry from "@sentry/nextjs";

import { InvoiceGenerationStatus, Prisma, ShipmentInvoiceStatus, ShipmentStatus, TaxDocType } from "@/generated/prisma";
import { prisma } from "@/utils/db";
import { documentFromRow } from "@/lib/invoices/tax/build";
import { creditNotesEnabled, issuerIsConfigured } from "@/lib/invoices/tax/config";
import { allocateInvoiceNumber } from "@/lib/invoices/tax/numbering";
import { renderInvoicePdf, uploadInvoicePdf } from "@/lib/invoices/tax/pdf/render";

import { inngest, shipmentCancelled } from "../client";

function noteFor(original: { invoiceNumber: string | null; issueDate: Date }): string {
  const date = original.issueDate.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });
  return `Reverses tax invoice ${original.invoiceNumber ?? ""} dated ${date}. Any refund is credited separately.`;
}

export const issueCreditNote = inngest.createFunction(
  {
    id: "issue-credit-note",
    name: "Issue credit note for a cancelled booking",
    triggers: [shipmentCancelled],
    // Shares the counter rows with invoice issue; one at a time per org.
    concurrency: { limit: 1, key: "event.data.orgId" },
    retries: 4,
    onFailure: async ({ event, error }) => {
      Sentry.captureException(error, {
        tags: { location: "issueCreditNote", shipmentId: event.data.event.data.shipmentId as string },
      });
    },
  },
  async ({ event, step, logger }) => {
    const { shipmentId } = event.data;
    if (!creditNotesEnabled()) return { issued: false, reason: "switched off" };

    await step.sleep("grace-period", "24h");

    const prepared = await step.run("prepare-credit-note", async () => {
      if (!creditNotesEnabled() || !issuerIsConfigured()) return null;
      return prisma.$transaction(async (tx) => {
        const shipment = await tx.shipment.findUnique({ where: { id: shipmentId }, select: { status: true } });
        if (shipment?.status !== ShipmentStatus.CANCELLED) return null;

        const original = await tx.shipmentInvoice.findUnique({
          where: { shipmentId_docType: { shipmentId, docType: TaxDocType.TAX_INVOICE } },
        });
        // Nothing issued means nothing to reverse.
        if (!original?.invoiceNumber || original.generationStatus !== InvoiceGenerationStatus.READY) return null;

        const existing = await tx.shipmentInvoice.findUnique({
          where: { shipmentId_docType: { shipmentId, docType: TaxDocType.CREDIT_NOTE } },
        });
        if (existing?.generationStatus === InvoiceGenerationStatus.READY) return null;

        const issueDate = existing?.issueDate ?? new Date();
        const numbered =
          existing?.invoiceNumber && existing.financialYear
            ? { invoiceNumber: existing.invoiceNumber, financialYear: existing.financialYear }
            : await allocateInvoiceNumber(tx, TaxDocType.CREDIT_NOTE, issueDate);

        const copy = {
          orgId: original.orgId,
          shipmentId,
          docType: TaxDocType.CREDIT_NOTE,
          relatedInvoiceId: original.id,
          issueDate,
          invoiceNumber: numbered.invoiceNumber,
          financialYear: numbered.financialYear,
          taxableValue: original.taxableValue,
          cgstAmount: original.cgstAmount,
          sgstAmount: original.sgstAmount,
          igstAmount: original.igstAmount,
          totalTax: original.totalTax,
          total: original.total,
          taxRatePercent: original.taxRatePercent,
          currency: original.currency,
          taxNote: original.taxNote,
          pointsDiscountAmount: original.pointsDiscountAmount,
          discountAmount: original.discountAmount,
          placeOfSupplyCode: original.placeOfSupplyCode,
          placeOfSupplyName: original.placeOfSupplyName,
          sellerSnapshot: original.sellerSnapshot as Prisma.InputJsonValue,
          buyerSnapshot: original.buyerSnapshot as Prisma.InputJsonValue,
          shipmentSnapshot: original.shipmentSnapshot as Prisma.InputJsonValue,
          lineItems: original.lineItems as Prisma.InputJsonValue,
          status: ShipmentInvoiceStatus.CANCELLED,
        };
        const row = existing
          ? await tx.shipmentInvoice.update({ where: { id: existing.id }, data: { ...copy, generationAttempts: { increment: 1 } } })
          : await tx.shipmentInvoice.create({ data: { ...copy, generationAttempts: 1 } });

        await tx.shipmentInvoice.update({ where: { id: original.id }, data: { status: ShipmentInvoiceStatus.CANCELLED } });

        // Rendered as a plain document: no CANCELLED stamp on the credit note
        // itself, and the note names the invoice it reverses.
        const document = { ...documentFromRow({ ...row, paymentNote: noteFor(original) }), status: "PAID" as const };
        return { id: row.id, document };
      });
    });

    if (!prepared) {
      logger.info(`No credit note needed for shipment ${shipmentId}.`);
      return { issued: false };
    }

    const rendered = await step.run("render-pdf", async () => {
      const result = await renderInvoicePdf(prepared.document);
      return { base64: result.buffer.toString("base64"), fileName: result.fileName };
    });

    const uploaded = await step.run("upload-pdf", async () =>
      uploadInvoicePdf({ buffer: Buffer.from(rendered.base64, "base64"), fileName: rendered.fileName }),
    );

    await step.run("mark-ready", async () => {
      await prisma.shipmentInvoice.update({
        where: { id: prepared.id },
        data: {
          generationStatus: InvoiceGenerationStatus.READY,
          generatedAt: new Date(),
          generationError: null,
          fileUrl: uploaded.fileUrl,
          fileKey: uploaded.fileKey,
          fileName: uploaded.fileName,
          fileSize: uploaded.fileSize,
          mimeType: uploaded.mimeType,
        },
      });
    });

    return { issued: true, creditNoteId: prepared.id, number: prepared.document.invoiceNumber };
  },
);
