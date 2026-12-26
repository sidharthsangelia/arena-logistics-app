import { NextResponse } from "next/server";
import * as Sentry from "@sentry/nextjs";

import { prisma } from "@/utils/db";
import {
  ArenaForbiddenError,
  getActorName,
  requireArenaAdmin,
} from "@/utils/arena-auth";
import { InvoiceImportStatus, Prisma } from "@/generated/prisma";
import {
  IMPORT_MAX_FILE_BYTES,
  profileMatchScore,
} from "@/lib/invoices/import/config";
import { ImportParseError, hashFile, parseImportWorkbook } from "@/lib/invoices/import/parse";
import { listImportProfiles } from "@/lib/invoices/import/queries";

// exceljs and node:crypto. Node only.
export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * UPLOAD A VENDOR SHEET FOR BULK INVOICING
 * -----------------------------------------------------------------------------
 * POST /api/invoices/imports   multipart: file, profileId (optional)
 *
 * A route handler rather than a server action because server actions cap the
 * request body at 1 MB by default, and a month of shipments is bigger than
 * that. Arena admins only, checked here because proxy.ts does not guard /api.
 *
 * Reads the file, stores every row, and returns the new batch id. Nothing is
 * priced or numbered here: that happens on the review screen.
 */
export async function POST(req: Request) {
  try {
    const admin = await requireArenaAdmin();

    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Choose a file to upload." }, { status: 400 });
    }
    if (file.size > IMPORT_MAX_FILE_BYTES) {
      return NextResponse.json(
        { error: `The file is over ${IMPORT_MAX_FILE_BYTES / 1024 / 1024} MB. Split it into two files.` },
        { status: 400 },
      );
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const requestedProfile = String(form?.get("profileId") ?? "") || null;

    const profiles = await listImportProfiles();
    if (profiles.length === 0) {
      return NextResponse.json({ error: "No vendor is set up for imports." }, { status: 500 });
    }

    // Read once without a key to see the headers, then pick the vendor whose
    // columns match best unless the admin chose one.
    const preview = await parseImportWorkbook(bytes, file.name, null);
    const profile =
      profiles.find((p) => p.id === requestedProfile) ??
      [...profiles].sort(
        (a, b) =>
          profileMatchScore(preview.headers, b.columns) -
          profileMatchScore(preview.headers, a.columns),
      )[0]!;

    const parsed = await parseImportWorkbook(bytes, file.name, profile.keyHeader);

    const fileHash = hashFile(bytes);
    const earlier = await prisma.invoiceImportBatch.findFirst({
      where: { fileHash, status: { not: InvoiceImportStatus.DISCARDED } },
      select: { id: true, createdAt: true, status: true },
    });
    if (earlier) {
      return NextResponse.json(
        {
          error:
            earlier.status === InvoiceImportStatus.ISSUED
              ? "This exact file was already imported and issued. Open the earlier import instead."
              : "This exact file is already uploaded. Open the earlier import instead.",
          existingId: earlier.id,
        },
        { status: 409 },
      );
    }

    const batch = await prisma.$transaction(
      async (tx) => {
        const created = await tx.invoiceImportBatch.create({
          data: {
            profileId: profile.id,
            fileName: file.name.slice(0, 200),
            fileHash,
            fileSize: file.size,
            sheetName: parsed.sheetName.slice(0, 100),
            headers: parsed.headers,
            rowCount: parsed.rows.length,
            parseNotes: parsed.notes as unknown as Prisma.InputJsonValue,
            issueDate: todayIst(),
            paymentTerms: "NET_30",
            createdById: admin.userId,
            createdByName: await getActorName(admin.userId),
          },
        });
        for (let i = 0; i < parsed.rows.length; i += 500) {
          await tx.invoiceImportRow.createMany({
            data: parsed.rows.slice(i, i + 500).map((r) => ({
              batchId: created.id,
              sheetRow: r.sheetRow,
              raw: r.raw as Prisma.InputJsonValue,
            })),
          });
        }
        return created;
      },
      { timeout: 60_000 },
    );

    return NextResponse.json({ id: batch.id, profile: profile.name, rows: parsed.rows.length });
  } catch (error) {
    if (error instanceof ArenaForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    if (error instanceof ImportParseError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    Sentry.captureException(error, { tags: { location: "invoiceImportUpload" } });
    return NextResponse.json(
      { error: "The file could not be imported because of an unexpected error. Try again." },
      { status: 500 },
    );
  }
}

/** Midnight today in India, stored the way the invoice builder stores dates. */
function todayIst(): Date {
  const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  return new Date(`${ymd}T00:00:00.000Z`);
}
