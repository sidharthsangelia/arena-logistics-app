/**
 * POST /api/ledger/bills   (multipart form)
 *
 * Creates a vendor bill from its typed header and file, then reads its lines
 * (docs/adminLedger.md section 6, upload flow):
 *   AI      the PDF is stored and read in the background (readVendorBill)
 *   SHEET   the Excel or CSV is read now with the vendor's column mapping
 *   MANUAL  the pasted lines are read now; a PDF, if given, is kept for record
 *
 * A form rather than a server action because it carries a file of up to 16 MB.
 * Behind the ledger lock, checked here.
 *
 * GET /api/ledger/bills?from=&to=  lists bills in an IST date range.
 */

import type { NextRequest } from "next/server";
import * as Sentry from "@sentry/nextjs";
import { UTApi } from "uploadthing/server";
import { z } from "zod";

import { prisma } from "@/utils/db";
import { Prisma, VendorBillReader, VendorBillStatus, VendorBillType, VendorBillPaidFrom } from "@/generated/prisma";
import { inngest, vendorBillReadRequested } from "@/lib/inngest/client";
import { ledgerRouteGuard } from "@/lib/ledger/access.server";
import { ledgerActor } from "@/lib/ledger/actor.server";
import { audit } from "@/lib/ledger/audit.server";
import { istDayStart } from "@/lib/ledger/dates";
import { parseSalesParams, rangeOf } from "@/lib/ledger/sales";
import { aiReaderConfigured } from "@/lib/ledger/vendorBills/aiReader.server";
import { applyReadLines } from "@/lib/ledger/vendorBills/bills.server";
import { listBills } from "@/lib/ledger/vendorBills/queries.server";
import { dueDateFor, parsePastedLines } from "@/lib/ledger/vendorBills/rules";
import { ImportParseError, SheetMappingNeeded, isSheetMapping, readSheetLines } from "@/lib/ledger/vendorBills/sheet.server";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_BYTES = 16 * 1024 * 1024;
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const optDay = z.union([day, z.literal("")]).optional().default("");
const amount = z.coerce.number().finite().min(0);

const headerSchema = z.object({
  vendorId: z.string().min(1, "Pick the vendor"),
  type: z.enum(["INVOICE", "CREDIT_NOTE", "DEBIT_NOTE"]),
  billNumber: z.string().trim().min(1, "Type the bill number").max(80),
  billDate: day,
  periodFrom: optDay,
  periodTo: optDay,
  dueDate: optDay,
  taxableTotal: amount,
  gstTotal: amount,
  billTotal: amount.refine((n) => n > 0, "Type the bill total"),
  tdsAmount: amount.default(0),
  paidFrom: z.enum(["UNPAID", "VENDOR_WALLET", "BANK"]),
  reader: z.enum(["AI", "SHEET", "MANUAL"]),
  pasted: z.string().max(500_000).optional().default(""),
  mapping: z.string().optional().default(""),
  notes: z.string().trim().max(2000).optional().default(""),
});

function bad(error: string, status = 400, extra: Record<string, unknown> = {}) {
  return Response.json({ error, ...extra }, { status });
}

export async function GET(req: NextRequest) {
  const refused = await ledgerRouteGuard();
  if (refused) return refused;
  try {
    const p = parseSalesParams(req.nextUrl.searchParams);
    return Response.json(await listBills(rangeOf(p)), { headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
    Sentry.captureException(error, { tags: { location: "ledgerBillsList" } });
    return bad("Could not load bills.", 500);
  }
}

export async function POST(req: Request) {
  const refused = await ledgerRouteGuard();
  if (refused) return refused;

  return Sentry.withScope(async (scope) => {
    scope.setTag("route", "ledgerBillUpload");
    try {
      const actor = await ledgerActor();
      const form = await req.formData().catch(() => null);
      if (!form) return bad("The form did not arrive. Try again.");
      const fields = Object.fromEntries([...form.entries()].filter(([, v]) => typeof v === "string"));
      const parsed = headerSchema.safeParse(fields);
      if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Check the form.");
      const h = parsed.data;

      const file = form.get("file");
      const hasFile = file instanceof File && file.size > 0;
      if (hasFile && file.size > MAX_BYTES) return bad("The file is over 16 MB.");
      if (h.reader !== "MANUAL" && !hasFile) return bad("Attach the bill.");
      if (h.reader === "AI" && hasFile && !file.name.toLowerCase().endsWith(".pdf")) {
        return bad("The AI reader takes a PDF. For Excel or CSV, choose the statement option.");
      }
      if (h.reader === "AI" && !aiReaderConfigured()) {
        return bad("The AI reader is not set up on this server (OPENAI_API_KEY). Paste the lines instead.");
      }

      const vendor = await prisma.vendor.findUnique({ where: { id: h.vendorId } });
      if (!vendor) return bad("Unknown vendor.");

      const dupe = await prisma.vendorBill.findUnique({
        where: { vendorId_billNumber_type: { vendorId: vendor.id, billNumber: h.billNumber, type: h.type as VendorBillType } },
        select: { id: true, status: true },
      });
      if (dupe) {
        return bad(`Bill ${h.billNumber} from this vendor is already in the ledger.`, 409, { billId: dupe.id });
      }

      // Read a sheet or pasted lines BEFORE storing anything, so a bad file
      // costs nothing and the boss can fix the mapping and resend.
      const bytes = hasFile ? new Uint8Array(await file.arrayBuffer()) : null;
      let lines: ReturnType<typeof parsePastedLines>["lines"] | null = null;
      let warnings: string[] = [];
      let mappingToSave: unknown = null;
      if (h.reader === "SHEET") {
        let mapping = null;
        if (h.mapping) {
          try {
            const m = JSON.parse(h.mapping);
            if (isSheetMapping(m)) mapping = m;
          } catch {
            // fall through to the saved or guessed mapping
          }
        }
        if (!mapping && isSheetMapping(vendor.sheetMapping)) mapping = vendor.sheetMapping;
        try {
          const read = await readSheetLines(bytes!, file instanceof File ? file.name : "bill.xlsx", mapping);
          lines = read.lines;
          warnings = read.errors;
          mappingToSave = read.mapping;
        } catch (error) {
          if (error instanceof SheetMappingNeeded) return bad(error.message, 422, { headers: error.headers });
          if (error instanceof ImportParseError) return bad(error.message, 422);
          throw error;
        }
        if (lines.length === 0) return bad("No AWB lines were found in that sheet with these columns.", 422);
      } else if (h.reader === "MANUAL") {
        const p = parsePastedLines(h.pasted);
        if (p.lines.length === 0) return bad(p.errors[0] ?? "Paste at least one line: AWB, taxable, GST, total.");
        lines = p.lines;
        warnings = p.errors;
      }

      let stored: { url: string; key: string; name: string; size: number; type: string } | null = null;
      if (hasFile && bytes) {
        const utapi = new UTApi();
        const up = await utapi.uploadFiles(new File([bytes], file.name, { type: file.type || "application/octet-stream" }));
        if (up.error || !up.data) throw new Error(`Bill upload failed: ${up.error?.message ?? "unknown"}`);
        stored = { url: up.data.ufsUrl, key: up.data.key, name: file.name, size: file.size, type: file.type };
      }

      const billDate = istDayStart(h.billDate);
      const bill = await prisma.$transaction(async (tx) => {
        const row = await tx.vendorBill.create({
          data: {
            vendorId: vendor.id,
            type: h.type as VendorBillType,
            billNumber: h.billNumber,
            billDate,
            periodFrom: h.periodFrom ? istDayStart(h.periodFrom) : null,
            periodTo: h.periodTo ? istDayStart(h.periodTo) : null,
            dueDate: h.dueDate
              ? istDayStart(h.dueDate)
              : h.paidFrom === "UNPAID"
                ? dueDateFor(billDate, vendor.paymentTermsDays)
                : null,
            taxableTotal: h.taxableTotal,
            gstTotal: h.gstTotal,
            billTotal: h.billTotal,
            tdsAmount: h.tdsAmount,
            paidFrom: h.paidFrom as VendorBillPaidFrom,
            reader: h.reader as VendorBillReader,
            status: h.reader === "AI" ? VendorBillStatus.READING : VendorBillStatus.NEEDS_REVIEW,
            fileUrl: stored?.url ?? null,
            fileKey: stored?.key ?? null,
            fileName: stored?.name ?? null,
            fileSize: stored?.size ?? null,
            mimeType: stored?.type ?? null,
            notes: h.notes || null,
            createdById: actor.userId,
            createdByName: actor.userName,
          },
        });
        if (mappingToSave) {
          await tx.vendor.update({ where: { id: vendor.id }, data: { sheetMapping: mappingToSave as Prisma.InputJsonValue } });
        }
        await audit(tx, { entity: "VendorBill", entityId: row.id, action: "create", after: { ...h, pasted: undefined }, ...actor });
        return row;
      });

      if (h.reader === "AI") {
        await inngest.send({ name: vendorBillReadRequested.name, data: { billId: bill.id } });
        return Response.json({ id: bill.id, reading: true });
      }

      const applied = await applyReadLines(bill.id, lines!, actor);
      return Response.json({ id: bill.id, lines: applied.lines, warnings });
    } catch (error) {
      console.error("[ledgerBillUpload]", error);
      Sentry.captureException(error);
      return bad("Could not save the bill. Try again.", 500);
    }
  });
}
