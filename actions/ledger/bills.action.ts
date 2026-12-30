"use server";

/**
 * Ledger writes on vendor bills after upload: decisions on lines (from the
 * bill screen and the Inbox), posting, voiding, correcting the typed header,
 * and reading the lines again. Every one checks the ledger lock and is audited
 * (lib/ledger/vendorBills/bills.server.ts). No types are exported from here.
 */

import * as Sentry from "@sentry/nextjs";
import { z } from "zod";

import { prisma } from "@/utils/db";
import { Prisma, VendorBillStatus } from "@/generated/prisma";
import { inngest, vendorBillReadRequested } from "@/lib/inngest/client";
import { LedgerInputError, ledgerActor, ledgerErrorMessage } from "@/lib/ledger/actor.server";
import { istDayStart } from "@/lib/ledger/dates";
import { aiReaderConfigured } from "@/lib/ledger/vendorBills/aiReader.server";
import {
  applyReadLines,
  decideLine,
  postBill,
  updateBillHeader,
  voidBill,
  type LineDecision,
} from "@/lib/ledger/vendorBills/bills.server";
import { parsePastedLines } from "@/lib/ledger/vendorBills/rules";
import { SheetMappingNeeded, isSheetMapping, readSheetLines } from "@/lib/ledger/vendorBills/sheet.server";

type Result = { ok: boolean; message: string; headers?: string[] };

async function run(name: string, fn: () => Promise<string | Result>, fallback: string): Promise<Result> {
  return Sentry.withScope(async (scope) => {
    scope.setTag("action", name);
    try {
      const out = await fn();
      return typeof out === "string" ? { ok: true, message: out } : out;
    } catch (error) {
      const { message, expected } = ledgerErrorMessage(error, fallback);
      if (!expected) {
        console.error(`[${name}]`, error);
        Sentry.captureException(error);
      }
      return { ok: false, message };
    }
  });
}

const decisionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("accept") }),
  z.object({ kind: z.literal("raised"), note: z.string().trim().min(3, "Say what was raised with the vendor").max(500) }),
  z.object({ kind: z.literal("ignore"), note: z.string().trim().min(3, "Say why it is ignored").max(500) }),
  z.object({ kind: z.literal("match"), reference: z.string().trim().min(3, "Type the ARN or a waybill").max(60) }),
]);

export async function decideLineAction(lineId: string, decision: unknown): Promise<Result> {
  return run(
    "decideVendorBillLine",
    async () => {
      const actor = await ledgerActor();
      const d = decisionSchema.safeParse(decision);
      if (!d.success) throw new LedgerInputError(d.error.issues[0]?.message ?? "Check the form.");
      await decideLine(lineId, d.data as LineDecision, actor);
      return d.data.kind === "match" ? "Matched." : "Done.";
    },
    "Could not save that decision. Try again.",
  );
}

export async function postBillAction(billId: string, reason: string | null): Promise<Result> {
  return run(
    "postVendorBill",
    async () => {
      await postBill(billId, reason, await ledgerActor());
      return "Posted.";
    },
    "Could not post the bill. Try again.",
  );
}

export async function voidBillAction(billId: string, reason: string): Promise<Result> {
  return run(
    "voidVendorBill",
    async () => {
      const why = reason.trim();
      if (why.length < 3) throw new LedgerInputError("Say why the bill is void.");
      await voidBill(billId, why, await ledgerActor());
      return "Void. Its number is free for a corrected upload.";
    },
    "Could not void the bill. Try again.",
  );
}

const headerSchema = z.object({
  billNumber: z.string().trim().min(1).max(80),
  billDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dueDate: z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.literal("")]),
  taxableTotal: z.coerce.number().finite().min(0),
  gstTotal: z.coerce.number().finite().min(0),
  billTotal: z.coerce.number().finite().positive(),
});

export async function updateBillHeaderAction(billId: string, input: unknown): Promise<Result> {
  return run(
    "updateVendorBillHeader",
    async () => {
      const h = headerSchema.safeParse(input);
      if (!h.success) throw new LedgerInputError(h.error.issues[0]?.message ?? "Check the form.");
      await updateBillHeader(
        billId,
        {
          billNumber: h.data.billNumber,
          billDate: istDayStart(h.data.billDate),
          dueDate: h.data.dueDate ? istDayStart(h.data.dueDate) : null,
          taxableTotal: h.data.taxableTotal,
          gstTotal: h.data.gstTotal,
          billTotal: h.data.billTotal,
        },
        await ledgerActor(),
      );
      return "Saved. The checks ran again.";
    },
    "Could not save the header. Try again.",
  );
}

const rereadSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("ai") }),
  z.object({ mode: z.literal("paste"), text: z.string().min(1, "Paste the lines").max(500_000) }),
  z.object({
    mode: z.literal("sheet"),
    mapping: z.object({ awb: z.string(), taxable: z.string(), gst: z.array(z.string()), total: z.string().nullable() }).nullable(),
  }),
]);

export async function rereadBillAction(billId: string, input: unknown): Promise<Result> {
  return run(
    "rereadVendorBill",
    async () => {
      const actor = await ledgerActor();
      const r = rereadSchema.safeParse(input);
      if (!r.success) throw new LedgerInputError(r.error.issues[0]?.message ?? "Check the form.");
      const bill = await prisma.vendorBill.findUniqueOrThrow({
        where: { id: billId },
        select: { status: true, fileUrl: true, fileName: true, vendorId: true, vendor: { select: { sheetMapping: true } } },
      });
      if (bill.status === VendorBillStatus.POSTED || bill.status === VendorBillStatus.VOID) {
        throw new LedgerInputError("A posted or void bill cannot be read again. Void it and upload again.");
      }

      if (r.data.mode === "paste") {
        const p = parsePastedLines(r.data.text);
        if (p.lines.length === 0) throw new LedgerInputError(p.errors[0] ?? "No lines found.");
        const a = await applyReadLines(billId, p.lines, actor);
        return `${a.lines} lines read${p.errors.length ? `, ${p.errors.length} rows skipped` : ""}.`;
      }

      if (!bill.fileUrl) throw new LedgerInputError("This bill has no file to read. Paste the lines instead.");

      if (r.data.mode === "ai") {
        if (!aiReaderConfigured()) throw new LedgerInputError("The AI reader is not set up on this server (OPENAI_API_KEY).");
        if (!bill.fileName?.toLowerCase().endsWith(".pdf")) throw new LedgerInputError("The AI reader takes a PDF.");
        await prisma.vendorBill.update({ where: { id: billId }, data: { status: VendorBillStatus.READING, readError: null } });
        await inngest.send({ name: vendorBillReadRequested.name, data: { billId } });
        return "Reading again. This takes a minute or two.";
      }

      const res = await fetch(bill.fileUrl, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`Could not fetch the stored bill (${res.status}).`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      const mapping = r.data.mapping ?? (isSheetMapping(bill.vendor.sheetMapping) ? bill.vendor.sheetMapping : null);
      try {
        const read = await readSheetLines(bytes, bill.fileName ?? "bill.xlsx", mapping);
        if (read.lines.length === 0) throw new LedgerInputError("No AWB lines were found with these columns.");
        await prisma.vendor.update({
          where: { id: bill.vendorId },
          data: { sheetMapping: read.mapping as unknown as Prisma.InputJsonValue },
        });
        const a = await applyReadLines(billId, read.lines, actor);
        return `${a.lines} lines read.`;
      } catch (error) {
        if (error instanceof SheetMappingNeeded) {
          return { ok: false, message: error.message, headers: error.headers };
        }
        throw error;
      }
    },
    "Could not read the bill again. Try again.",
  );
}
