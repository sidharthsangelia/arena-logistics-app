/**
 * lib/inngest/functions/prepareImportPdfs.ts
 *
 * Makes the PDFs for a range of bulk-imported invoices so the range can be
 * downloaded as one ZIP.
 *
 * Ten invoices per step. A step is one HTTP call to /api/inngest with a 60
 * second budget, and a render plus upload takes about a second, so ten leaves
 * room for a slow upload without a timeout. Steps memoise: a retry after step 7
 * resumes at step 8 and never re-renders what is already stored.
 *
 * One invoice failing does not stop the rest. It is counted, the run finishes,
 * and the batch screen shows "3 could not be made" with a button to try those
 * again. The whole run failing (every retry exhausted) marks the batch FAILED
 * with the reason and reports to Sentry. Either way the admin sees it.
 */

import * as Sentry from "@sentry/nextjs";

import { InvoiceImportPdfStatus } from "@/generated/prisma";
import { prisma } from "@/utils/db";
import { ensureManualInvoicePdf } from "@/lib/invoices/manual/pdf/ensure";

import { importPdfsRequested, inngest } from "../client";

const PER_STEP = 10;
const PARALLEL = 3;

export const prepareImportPdfs = inngest.createFunction(
  {
    id: "prepare-import-pdfs",
    name: "Invoices: make PDFs for a bulk import range",
    triggers: [importPdfsRequested],
    // One run per batch, so two clicks never render the same invoices twice.
    concurrency: [{ limit: 1, key: "event.data.batchId" }, { limit: 3 }],
    retries: 3,
    onFailure: async ({ event, error }) => {
      const { batchId } = event.data.event.data as { batchId: string };
      Sentry.captureException(error, { tags: { location: "prepareImportPdfs", batchId } });
      await prisma.invoiceImportBatch
        .update({
          where: { id: batchId },
          data: {
            pdfStatus: InvoiceImportPdfStatus.FAILED,
            pdfError:
              "Making the PDFs stopped part way. The ones already made are kept; start again to finish the rest.",
          },
        })
        .catch(() => undefined);
    },
  },

  async ({ event, step }) => {
    const { batchId, from, to } = event.data;

    const ids = await step.run("list-missing", async () => {
      const rows = await prisma.manualInvoice.findMany({
        where: {
          importBatchId: batchId,
          importSequence: { gte: from, lte: to },
          fileUrl: null,
        },
        orderBy: { importSequence: "asc" },
        select: { id: true },
      });
      await prisma.invoiceImportBatch.update({
        where: { id: batchId },
        data: { pdfTotal: rows.length },
      });
      return rows.map((r) => r.id);
    });

    for (let i = 0; i < ids.length; i += PER_STEP) {
      const part = ids.slice(i, i + PER_STEP);
      await step.run(`render-${i / PER_STEP}`, async () => {
        let done = 0;
        let failed = 0;
        for (let j = 0; j < part.length; j += PARALLEL) {
          const results = await Promise.allSettled(
            part.slice(j, j + PARALLEL).map((id) => ensureManualInvoicePdf(id)),
          );
          for (const r of results) {
            if (r.status === "fulfilled") done++;
            else {
              failed++;
              Sentry.captureException(r.reason, {
                tags: { location: "prepareImportPdfs.invoice", batchId },
              });
            }
          }
        }
        await prisma.invoiceImportBatch.update({
          where: { id: batchId },
          data: { pdfDone: { increment: done }, pdfFailed: { increment: failed } },
        });
        return { done, failed };
      });
    }

    await step.run("finish", async () => {
      const batch = await prisma.invoiceImportBatch.findUniqueOrThrow({
        where: { id: batchId },
        select: { pdfFailed: true },
      });
      await prisma.invoiceImportBatch.update({
        where: { id: batchId },
        data: {
          pdfStatus: InvoiceImportPdfStatus.DONE,
          pdfError:
            batch.pdfFailed > 0
              ? `${batch.pdfFailed} PDF${batch.pdfFailed === 1 ? "" : "s"} could not be made. Start again to retry them.`
              : null,
        },
      });
    });

    return { total: ids.length };
  },
);
