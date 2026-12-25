"use server";

/**
 * actions/invoices/invoiceImports.action.ts
 *
 * Bulk invoice import: saving the review screen, issuing a batch, and asking
 * for its PDFs.
 *
 * ARENA ADMINS ONLY. Issuing creates numbered tax documents in Arena's name,
 * so every function checks for itself rather than trusting the route gate.
 *
 * ── HOW ISSUING STAYS GAPLESS ───────────────────────────────────────────────
 * 1. The batch is claimed (DRAFT or FAILED to ISSUING) with a conditional
 *    update, so a double click or a second admin cannot issue it twice.
 * 2. Everything is derived and every invoice is BUILT in memory first. Any
 *    problem stops here, before a number is touched.
 * 3. One short transaction reserves a contiguous block of numbers and writes
 *    it onto the batch. The shared counter is locked for one statement.
 * 4. One transaction writes every invoice. It either all lands or none does.
 * 5. If step 4 fails, the block is handed back when it is still the top of the
 *    series; otherwise it stays on the batch and Retry uses the same numbers.
 *    Either way the batch shows FAILED with the reason. Nothing fails quietly.
 * ────────────────────────────────────────────────────────────────────────────
 */

import { revalidatePath } from "next/cache";
import * as Sentry from "@sentry/nextjs";

import { prisma } from "@/utils/db";
import {
  ArenaForbiddenError,
  getActorName,
  requireArenaAdmin,
} from "@/utils/arena-auth";
import {
  InvoiceImportPdfStatus,
  InvoiceImportStatus,
  Prisma,
} from "@/generated/prisma";
import { issuerIsConfigured } from "@/lib/invoices/tax/config";
import {
  allocateSeriesBlock,
  releaseSeriesBlock,
  seriesFor,
} from "@/lib/invoices/tax/numbering";
import { ManualInvoiceBuildError } from "@/lib/invoices/manual/build";
import { PAYMENT_TERMS } from "@/lib/invoices/manual/config";
import {
  IMPORT_MAX_ZIP,
  headerKey,
  importColumnSchema,
  importSettingsSchema,
  resolveColumns,
  type ImportColumnConfig,
  type ImportSettings,
  type MarginRule,
} from "@/lib/invoices/import/config";
import { deriveImport } from "@/lib/invoices/import/derive";
import { buildImportRows } from "@/lib/invoices/import/issue";
import {
  alreadyBilledFor,
  firstValues,
  getImportBatchReview,
  keyOf,
  listBatchInvoices,
  pdfProgressOf,
  readColumns,
  type ImportedInvoiceRow,
  type ImportPdfProgress,
} from "@/lib/invoices/import/queries";
import { importPdfsRequested, inngest } from "@/lib/inngest/client";

type ActionResult<T = undefined> =
  | ({ ok: true } & (T extends undefined ? object : { data: T }))
  | { ok: false; error: string };

const IMPORTS_PATH = "/arena-dashboard/invoices/imports";

class ImportIssueError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportIssueError";
  }
}

function toMessage(error: unknown, location: string, fallback: string): string {
  if (error instanceof ArenaForbiddenError) return error.message;
  if (error instanceof ImportIssueError) return error.message;
  if (error instanceof ManualInvoiceBuildError) return error.message;
  Sentry.captureException(error, { tags: { location } });
  return fallback;
}

/** A batch can be edited until numbers are reserved for it. */
async function loadEditable(batchId: string) {
  const batch = await prisma.invoiceImportBatch.findUnique({
    where: { id: batchId },
    select: { id: true, status: true, profileId: true, firstSequence: true, headers: true },
  });
  if (!batch || batch.status === InvoiceImportStatus.DISCARDED) {
    throw new ImportIssueError("That import no longer exists.");
  }
  if (batch.status === InvoiceImportStatus.ISSUED) {
    throw new ImportIssueError("This import is already issued. Correct single invoices from their own page.");
  }
  if (batch.status === InvoiceImportStatus.ISSUING) {
    throw new ImportIssueError("This import is being issued right now.");
  }
  if (batch.firstSequence !== null) {
    throw new ImportIssueError(
      "Invoice numbers are already reserved for this import, so it can only be retried as it is.",
    );
  }
  return batch;
}

// ===========================================================================
// Saving the review screen
// ===========================================================================

/**
 * Save the column setup. It is saved to the VENDOR, not just this batch, so the
 * next file from them maps itself. Headers this file does not have are kept.
 */
export async function saveImportColumnsAction(
  batchId: string,
  columns: ImportColumnConfig[],
): Promise<ActionResult> {
  try {
    await requireArenaAdmin();
    const parsed = columns.map((c) => importColumnSchema.safeParse(c));
    const bad = parsed.find((p) => !p.success);
    if (bad && !bad.success) return { ok: false, error: bad.error.issues[0]!.message };

    const batch = await loadEditable(batchId);
    const profile = await prisma.invoiceImportProfile.findUniqueOrThrow({
      where: { id: batch.profileId },
      select: { columns: true },
    });

    const incoming = parsed.map((p) => (p as { data: ImportColumnConfig }).data);
    const incomingKeys = new Set(incoming.map((c) => headerKey(c.header)));
    const kept = readColumns(profile.columns).filter((c) => !incomingKeys.has(headerKey(c.header)));
    await prisma.invoiceImportProfile.update({
      where: { id: batch.profileId },
      data: { columns: [...incoming, ...kept] as unknown as Prisma.InputJsonValue },
    });

    revalidatePath(`${IMPORTS_PATH}/${batchId}`);
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: toMessage(error, "saveImportColumnsAction", "Could not save the column setup. Try again."),
    };
  }
}

export async function saveImportSettingsAction(
  batchId: string,
  settings: ImportSettings,
): Promise<ActionResult> {
  try {
    await requireArenaAdmin();
    const parsed = importSettingsSchema.safeParse(settings);
    if (!parsed.success) return { ok: false, error: parsed.error.issues[0]!.message };
    const v = parsed.data;
    if (v.paymentTerms && !PAYMENT_TERMS.some((t) => t.value === v.paymentTerms && t.days !== null)) {
      return { ok: false, error: "Pick payment terms from the list." };
    }
    const issueDate = v.issueDate ? new Date(v.issueDate) : null;
    if (issueDate && Number.isNaN(issueDate.getTime())) {
      return { ok: false, error: "The invoice date is not a valid date." };
    }

    await loadEditable(batchId);
    await prisma.invoiceImportBatch.update({
      where: { id: batchId },
      data: {
        assignments: v.assignments as unknown as Prisma.InputJsonValue,
        excludedRows: [...new Set(v.excludedRows)].sort((a, b) => a - b),
        issueDate,
        paymentTerms: v.paymentTerms,
      },
    });
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: toMessage(error, "saveImportSettingsAction", "Could not save your changes. Try again."),
    };
  }
}

export async function discardImportBatchAction(batchId: string): Promise<ActionResult> {
  try {
    await requireArenaAdmin();
    await loadEditable(batchId);
    await prisma.$transaction([
      prisma.invoiceImportRow.deleteMany({ where: { batchId } }),
      prisma.invoiceImportBatch.update({
        where: { id: batchId },
        data: { status: InvoiceImportStatus.DISCARDED },
      }),
    ]);
    revalidatePath(IMPORTS_PATH);
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: toMessage(error, "discardImportBatchAction", "Could not discard the import. Try again."),
    };
  }
}

// ===========================================================================
// Issuing
// ===========================================================================

/**
 * Issue every included row as its own invoice.
 *
 * `expected` is what the admin was looking at when they confirmed. The server
 * re-derives from what is stored and refuses if the two differ, so a stale tab
 * or a change saved by someone else in between cannot issue figures nobody saw.
 */
export async function issueImportBatchAction(
  batchId: string,
  expected: { count: number; taxable: number },
): Promise<ActionResult<{ count: number; firstNumber: string; lastNumber: string }>> {
  let claimed = false;
  try {
    const admin = await requireArenaAdmin();
    if (!issuerIsConfigured()) {
      return {
        ok: false,
        error: "Arena's own invoice details are not filled in yet. Set the INVOICE_ISSUER_* variables before issuing anything.",
      };
    }

    const claim = await prisma.invoiceImportBatch.updateMany({
      where: {
        id: batchId,
        status: { in: [InvoiceImportStatus.DRAFT, InvoiceImportStatus.FAILED] },
      },
      data: { status: InvoiceImportStatus.ISSUING, error: null },
    });
    if (claim.count === 0) {
      return { ok: false, error: "This import is already issued or being issued. Reload the page." };
    }
    claimed = true;

    const batch = await prisma.invoiceImportBatch.findUniqueOrThrow({
      where: { id: batchId },
      include: { profile: true },
    });
    const review = await getImportBatchReview(batchId);
    if (!review) throw new ImportIssueError("That import no longer exists.");

    const headers = review.headers;
    const columns = resolveColumns(headers, readColumns(batch.profile.columns), firstValues(review.rows, headers));
    const keys = review.rows
      .map((r) => keyOf(r, batch.profile.keyHeader))
      .filter((k): k is string => !!k);

    const derived = deriveImport({
      rows: review.rows,
      columns,
      keyHeader: batch.profile.keyHeader,
      assignments: review.assignments,
      excludedRows: review.excludedRows,
      parties: review.parties,
      alreadyBilled: await alreadyBilledFor(batch.profileId, keys),
      issueDate: review.issueDate,
    });
    if (!derived.ready) throw new ImportIssueError(derived.blockers[0]!);
    if (
      derived.counts.included !== expected.count ||
      Math.abs(derived.totals.taxable - expected.taxable) > 0.005
    ) {
      throw new ImportIssueError(
        "This import changed since you looked at it. Reload the page, check the totals and issue again.",
      );
    }

    const included = derived.rows.filter((r) => !r.excluded);
    const issueDate = new Date(review.issueDate!);
    const partyIds = [...new Set(included.map((r) => r.billingPartyId!))];
    const parties = new Map(
      (
        await prisma.billingParty.findMany({ where: { id: { in: partyIds }, deletedAt: null } })
      ).map((p) => [p.id, p]),
    );
    const actor = { id: admin.userId, name: await getActorName(admin.userId) };

    // Build everything once with placeholder numbers. A build error here costs
    // nothing: no number has been taken yet.
    buildImportRows(included, {
      batchId,
      profileId: batch.profileId,
      issueDate,
      paymentTerms: review.paymentTerms,
      financialYear: "PREFLIGHT",
      firstSequence: 1,
      parties,
      actor,
    });

    // ── reserve, or reuse what an earlier failed attempt reserved ──────────
    const series = seriesFor(false);
    let block =
      batch.firstSequence !== null && batch.lastSequence !== null && batch.financialYear
        ? {
            financialYear: batch.financialYear,
            firstSequence: batch.firstSequence,
            lastSequence: batch.lastSequence,
          }
        : null;
    let reservedNow = false;
    if (block) {
      if (block.lastSequence - block.firstSequence + 1 !== included.length) {
        throw new ImportIssueError(
          "The reserved numbers no longer match the rows in this import. Ask a developer before retrying.",
        );
      }
    } else {
      block = await prisma.$transaction(async (tx) => {
        const b = await allocateSeriesBlock(tx, series, issueDate, included.length);
        await tx.invoiceImportBatch.update({
          where: { id: batchId },
          data: { financialYear: b.financialYear, firstSequence: b.firstSequence, lastSequence: b.lastSequence },
        });
        return b;
      });
      reservedNow = true;
    }

    const built = buildImportRows(included, {
      batchId,
      profileId: batch.profileId,
      issueDate: batch.issueDate ?? issueDate,
      paymentTerms: review.paymentTerms,
      financialYear: block.financialYear,
      firstSequence: block.firstSequence,
      parties,
      actor,
    });

    const marginRules: MarginRule[] = review.assignments.at(-1)?.margins ?? [];

    try {
      await prisma.$transaction(
        async (tx) => {
          for (const part of chunk(built.invoices, 200)) await tx.manualInvoice.createMany({ data: part });
          for (const part of chunk(built.consignments, 200)) {
            await tx.manualInvoiceConsignment.createMany({ data: part });
          }
          for (const part of chunk(built.charges, 1000)) await tx.manualInvoiceCharge.createMany({ data: part });
          for (const part of chunk(built.shipments, 500)) {
            await tx.invoiceImportShipment.createMany({ data: part });
          }
          await tx.invoiceImportBatch.update({
            where: { id: batchId },
            data: {
              status: InvoiceImportStatus.ISSUED,
              issuedColumns: columns as unknown as Prisma.InputJsonValue,
              issuedCount: built.invoices.length,
              issuedTotal: built.total,
              costTotal: built.cost,
              marginTotal: built.margin,
              issuedAt: new Date(),
              issuedByName: actor.name,
              error: null,
              failedAt: null,
            },
          });
          await tx.invoiceImportProfile.update({
            where: { id: batch.profileId },
            data: { lastMarginRules: marginRules as unknown as Prisma.InputJsonValue },
          });
        },
        { timeout: 120_000, maxWait: 10_000 },
      );
    } catch (error) {
      // Nothing was written. Give the numbers back if they are still the top
      // of the series, so a fix-and-retry later does not leave a hole.
      if (reservedNow) {
        const released = await prisma
          .$transaction(async (tx) => {
            const ok = await releaseSeriesBlock(tx, series, block!);
            if (ok) {
              await tx.invoiceImportBatch.update({
                where: { id: batchId },
                data: { financialYear: null, firstSequence: null, lastSequence: null },
              });
            }
            return ok;
          })
          .catch(() => false);
        if (!released) {
          Sentry.captureMessage("Import issue failed with numbers kept on the batch", {
            level: "warning",
            extra: { batchId, block },
          });
        }
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new ImportIssueError(
          "A shipment in this file was billed by another import a moment ago. Reload the page to see which.",
        );
      }
      throw error;
    }

    revalidatePath(IMPORTS_PATH);
    revalidatePath("/arena-dashboard/invoices");
    revalidatePath("/invoices");

    const first = built.invoices[0]!.invoiceNumber!;
    const last = built.invoices.at(-1)!.invoiceNumber!;
    return { ok: true, data: { count: built.invoices.length, firstNumber: first, lastNumber: last } };
  } catch (error) {
    const message = toMessage(
      error,
      "issueImportBatchAction",
      "Issuing stopped because of an unexpected error. No invoices were created. The team has been alerted; try again in a few minutes.",
    );
    if (claimed) {
      await prisma.invoiceImportBatch
        .update({
          where: { id: batchId },
          data: {
            // A problem found before any number was taken leaves the batch
            // editable; only a reservation makes it a FAILED retry.
            status: InvoiceImportStatus.FAILED,
            error: message,
            failedAt: new Date(),
          },
        })
        .catch((e) => Sentry.captureException(e, { tags: { location: "issueImportBatchAction.markFailed" } }));
      // An editable failure goes straight back to DRAFT so the admin can fix it.
      await prisma.invoiceImportBatch
        .updateMany({
          where: { id: batchId, status: InvoiceImportStatus.FAILED, firstSequence: null },
          data: { status: InvoiceImportStatus.DRAFT },
        })
        .catch(() => undefined);
    }
    revalidatePath(`${IMPORTS_PATH}/${batchId}`);
    return { ok: false, error: message };
  }
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

// ===========================================================================
// Issued invoices and their PDFs
// ===========================================================================

export async function listBatchInvoicesAction(
  batchId: string,
): Promise<ActionResult<ImportedInvoiceRow[]>> {
  try {
    await requireArenaAdmin();
    return { ok: true, data: await listBatchInvoices(batchId) };
  } catch (error) {
    return { ok: false, error: toMessage(error, "listBatchInvoicesAction", "Could not load the invoices.") };
  }
}

/**
 * Start making the PDFs for invoices `from` to `to` (running numbers, both
 * inclusive) in the background. Ones already made are skipped.
 */
export async function requestImportPdfsAction(
  batchId: string,
  from: number,
  to: number,
): Promise<ActionResult<ImportPdfProgress>> {
  try {
    const admin = await requireArenaAdmin();
    const batch = await prisma.invoiceImportBatch.findUnique({
      where: { id: batchId },
      select: { status: true, firstSequence: true, lastSequence: true, pdfStatus: true },
    });
    if (!batch || batch.status !== InvoiceImportStatus.ISSUED) {
      return { ok: false, error: "Only an issued import has PDFs to make." };
    }
    if (!Number.isInteger(from) || !Number.isInteger(to) || from > to) {
      return { ok: false, error: "Enter a range that starts at or before where it ends." };
    }
    if (from < batch.firstSequence! || to > batch.lastSequence!) {
      return { ok: false, error: "That range is outside this import's invoices." };
    }
    if (to - from + 1 > IMPORT_MAX_ZIP) {
      return { ok: false, error: `Ask for at most ${IMPORT_MAX_ZIP} invoices at a time.` };
    }

    const missing = await prisma.manualInvoice.count({
      where: { importBatchId: batchId, importSequence: { gte: from, lte: to }, fileUrl: null },
    });

    // Claim the preparation slot. One run per batch at a time keeps a second
    // click from rendering the same PDFs twice.
    const claimed = await prisma.invoiceImportBatch.updateMany({
      where: { id: batchId, pdfStatus: { not: InvoiceImportPdfStatus.RUNNING } },
      data: {
        pdfStatus: missing === 0 ? InvoiceImportPdfStatus.DONE : InvoiceImportPdfStatus.RUNNING,
        pdfFrom: from,
        pdfTo: to,
        pdfTotal: missing,
        pdfDone: 0,
        pdfFailed: 0,
        pdfError: null,
        pdfRunAt: new Date(),
      },
    });
    if (claimed.count === 0) {
      return { ok: false, error: "PDFs for this import are already being made. Wait for that to finish." };
    }

    if (missing > 0) {
      try {
        await inngest.send({
          name: importPdfsRequested.name,
          data: { batchId, from, to, requestedByUserId: admin.userId },
        });
      } catch (error) {
        await prisma.invoiceImportBatch.update({
          where: { id: batchId },
          data: {
            pdfStatus: InvoiceImportPdfStatus.FAILED,
            pdfError: "The background job could not be started. Try again.",
          },
        });
        throw error;
      }
    }

    const fresh = await prisma.invoiceImportBatch.findUniqueOrThrow({ where: { id: batchId } });
    return { ok: true, data: pdfProgressOf(fresh) };
  } catch (error) {
    return {
      ok: false,
      error: toMessage(error, "requestImportPdfsAction", "Could not start making the PDFs. Try again."),
    };
  }
}

export async function getImportPdfProgressAction(
  batchId: string,
): Promise<ActionResult<ImportPdfProgress>> {
  try {
    await requireArenaAdmin();
    const batch = await prisma.invoiceImportBatch.findUnique({ where: { id: batchId } });
    if (!batch) return { ok: false, error: "That import no longer exists." };
    return { ok: true, data: pdfProgressOf(batch) };
  } catch (error) {
    return { ok: false, error: toMessage(error, "getImportPdfProgressAction", "Could not check progress.") };
  }
}
