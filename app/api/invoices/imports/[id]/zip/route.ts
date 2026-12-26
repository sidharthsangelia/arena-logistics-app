import { NextResponse } from "next/server";
import * as Sentry from "@sentry/nextjs";
import JSZip from "jszip";

import { prisma } from "@/utils/db";
import { ArenaForbiddenError, requireArenaAdmin } from "@/utils/arena-auth";
import { IMPORT_MAX_ZIP } from "@/lib/invoices/import/config";

export const runtime = "nodejs";
export const maxDuration = 60;

/** How many stored PDFs are fetched from storage at once. */
const PARALLEL = 8;

/**
 * GET /api/invoices/imports/<batchId>/zip?from=<seq>&to=<seq>
 *
 * One ZIP of the PDFs for a range of a bulk import's invoices, by running
 * number. Only packs PDFs that already exist: making them is the background
 * job's work (prepareImportPdfs), so this request never renders and stays well
 * inside its time limit. If any in the range are missing it refuses with the
 * count, rather than handing over a ZIP that is quietly short. Admins only.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    await requireArenaAdmin();
    const url = new URL(req.url);
    const from = Number(url.searchParams.get("from"));
    const to = Number(url.searchParams.get("to"));
    if (!Number.isInteger(from) || !Number.isInteger(to) || from > to) {
      return NextResponse.json({ error: "Give a valid range." }, { status: 400 });
    }
    if (to - from + 1 > IMPORT_MAX_ZIP) {
      return NextResponse.json({ error: `At most ${IMPORT_MAX_ZIP} invoices per ZIP.` }, { status: 400 });
    }

    const invoices = await prisma.manualInvoice.findMany({
      where: { importBatchId: id, importSequence: { gte: from, lte: to } },
      orderBy: { importSequence: "asc" },
      select: { invoiceNumber: true, fileUrl: true, fileName: true },
    });
    if (invoices.length === 0) {
      return NextResponse.json({ error: "No invoices in that range." }, { status: 404 });
    }
    const missing = invoices.filter((i) => !i.fileUrl).length;
    if (missing > 0) {
      return NextResponse.json(
        { error: `${missing} PDF${missing === 1 ? " is" : "s are"} not made yet. Prepare the range first.`, missing },
        { status: 409 },
      );
    }

    const zip = new JSZip();
    for (let i = 0; i < invoices.length; i += PARALLEL) {
      await Promise.all(
        invoices.slice(i, i + PARALLEL).map(async (inv) => {
          const res = await fetch(inv.fileUrl!);
          if (!res.ok) {
            throw new Error(`Storage returned ${res.status} for ${inv.invoiceNumber}`);
          }
          const name = (inv.fileName ?? `${inv.invoiceNumber}.pdf`).replace(/[^A-Za-z0-9._-]/g, "_");
          // PDFs are already compressed; storing them is faster and no bigger.
          zip.file(name, new Uint8Array(await res.arrayBuffer()), { compression: "STORE" });
        }),
      );
    }
    const body = await zip.generateAsync({ type: "uint8array" });

    const first = invoices[0]!.invoiceNumber;
    const last = invoices.at(-1)!.invoiceNumber;
    return new NextResponse(body as unknown as BodyInit, {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="invoices-${first}-to-${last}.zip"`,
        "Content-Length": String(body.byteLength),
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof ArenaForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    Sentry.captureException(error, { tags: { location: "importZipRoute" }, extra: { id } });
    return NextResponse.json(
      { error: "The ZIP could not be built. Try again, or a smaller range." },
      { status: 500 },
    );
  }
}
