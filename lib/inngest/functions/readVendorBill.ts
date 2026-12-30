/**
 * lib/inngest/functions/readVendorBill.ts
 *
 * Reads a vendor's PDF bill with the AI reader and matches its lines
 * (lib/ledger/vendorBills). Four steps, so a retry never repeats a finished
 * one and the long model call is made by Inngest itself rather than inside our
 * 60 second route limit (see aiReader.server.ts).
 *
 * A bill the reader cannot read is never lost: it moves to Needs review with
 * the reason, and the boss can read it again or paste the lines.
 */

import * as Sentry from "@sentry/nextjs";

import { prisma } from "@/utils/db";
import { VendorBillStatus } from "@/generated/prisma";
import {
  BillReadError,
  billModel,
  buildReadRequest,
  deleteBillFile,
  parseReadResponse,
  uploadBillPdf,
} from "@/lib/ledger/vendorBills/aiReader.server";
import { applyReadLines, markReadFailed } from "@/lib/ledger/vendorBills/bills.server";

import { inngest, vendorBillReadRequested } from "../client";

const READER = { userId: null, userName: "AI reader" };

export const readVendorBill = inngest.createFunction(
  {
    id: "ledger-read-vendor-bill",
    name: "Ledger: read a vendor bill PDF",
    triggers: [vendorBillReadRequested],
    concurrency: [{ limit: 1, key: "event.data.billId" }, { limit: 3 }],
    retries: 2,
    onFailure: async ({ event, error }) => {
      const { billId } = event.data.event.data as { billId: string };
      Sentry.captureException(error, { tags: { location: "readVendorBill", billId } });
      await markReadFailed(
        billId,
        error instanceof BillReadError ? error.message : "Reading the bill failed. Read it again, or paste the lines.",
      ).catch(() => undefined);
    },
  },
  async ({ event, step }) => {
    const { billId } = event.data;

    const prep = await step.run("upload-pdf", async () => {
      const bill = await prisma.vendorBill.findUnique({
        where: { id: billId },
        select: { status: true, fileUrl: true, fileName: true, vendor: { select: { legalName: true, tradeName: true } } },
      });
      if (!bill || !bill.fileUrl) return null;
      if (bill.status === VendorBillStatus.POSTED || bill.status === VendorBillStatus.VOID) return null;
      const res = await fetch(bill.fileUrl, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`Could not fetch the stored bill (status ${res.status}).`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      const fileId = await uploadBillPdf(bytes, bill.fileName ?? "bill.pdf");
      return { fileId, vendorName: bill.vendor.tradeName || bill.vendor.legalName };
    });
    if (!prep) return { skipped: "bill gone, posted, void or has no file" };

    const model = step.ai.models.openai({ model: billModel(), apiKey: process.env.OPENAI_API_KEY });
    const answer = await step.ai.infer("read-lines", {
      model,
      // The adapter's types allow only text in a user message, but the body is
      // sent to OpenAI as is, and the chat completions API takes a file part.
      body: buildReadRequest(prep.fileId, prep.vendorName) as unknown as Parameters<
        typeof step.ai.infer<typeof model>
      >[1]["body"],
    });

    const result = await step.run("apply-lines", async () => {
      try {
        const lines = parseReadResponse(answer);
        const applied = await applyReadLines(billId, lines, READER, {
          readerRaw: { model: billModel(), lines: lines.length },
        });
        return { lines: applied.lines, posted: applied.checks.every((c) => c.ok || !c.blocking) };
      } catch (error) {
        if (error instanceof BillReadError) {
          await markReadFailed(billId, error.message);
          return { failed: error.message };
        }
        throw error;
      }
    });

    await step.run("delete-pdf", () => deleteBillFile(prep.fileId));
    return result;
  },
);
