import { NextResponse } from "next/server";
import * as Sentry from "@sentry/nextjs";

import { ArenaForbiddenError, requireArenaAdmin } from "@/utils/arena-auth";
import {
  ManualPdfUnavailableError,
  ensureManualInvoicePdf,
} from "@/lib/invoices/manual/pdf/ensure";

// Renders with @react-pdf/renderer when the PDF has never been made. Node only.
export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * GET /api/invoices/manual-pdf/<id>            open in the browser
 * GET /api/invoices/manual-pdf/<id>?download=1 save as a file
 *
 * The admin's way to a manual invoice PDF that may not exist yet. Invoices from
 * a bulk import are issued without one and made the first time someone asks;
 * after that this simply streams the stored file. Arena admins only.
 *
 * Not under /api/invoices/[kind]/... on purpose: a static "manual" folder there
 * would capture the tenant's /api/invoices/manual/<id>/download as well.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    await requireArenaAdmin();
    const pdf = await ensureManualInvoicePdf(id);

    const upstream = await fetch(pdf.fileUrl);
    if (!upstream.ok || !upstream.body) {
      Sentry.captureMessage("Manual invoice PDF: storage fetch failed", {
        level: "error",
        extra: { id, status: upstream.status },
      });
      return NextResponse.json(
        { error: "The invoice file could not be fetched. Try again shortly." },
        { status: 502 },
      );
    }

    const download = new URL(req.url).searchParams.get("download") === "1";
    const name = pdf.fileName.replace(/[^\x20-\x7E]/g, "_").replace(/["\r\n]/g, "");
    return new NextResponse(upstream.body, {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${name}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof ArenaForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    if (error instanceof ManualPdfUnavailableError) {
      return NextResponse.json({ error: error.message }, { status: 404 });
    }
    Sentry.captureException(error, { tags: { location: "manualPdfRoute" }, extra: { id } });
    return NextResponse.json({ error: "Could not prepare that PDF. Try again." }, { status: 500 });
  }
}
