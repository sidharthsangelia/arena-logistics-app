import { NextResponse } from "next/server";
import * as Sentry from "@sentry/nextjs";

import { prisma } from "@/utils/db";
import { ArenaForbiddenError, requireArenaMember } from "@/utils/arena-auth";
import {
  DelipackApiError,
  downloadDocument,
  downloadUrl,
  labelUrls,
  lrCopy,
} from "@/lib/delipack/client";
import { findUrls, splitAccountRef } from "@/lib/delipack/bookingShape";
import { isDelipackAccountKey } from "@/lib/delipack/accountKeys";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * GET /api/delipack/<shipmentId>/document?type=lr_copy|pod|label
 *
 * Live Delhivery documents for an LR booked through Delipack, for Arena ops:
 *   lr_copy  the LR copy (GET /lr_copy/print/{lrn})
 *   pod      the proof of delivery (GET /document/download, doc_type LM_POD)
 *   label    a fresh box label (GET /label/get_urls/std/{lrn}); the stored one
 *            is on the shipment already, this is for a re-print
 *
 * Streamed, never stored: these change (a POD appears after delivery) and the
 * vendor is the source of truth. Arena members only, because the documents
 * name the carrier account.
 */
const TYPES = new Set(["lr_copy", "pod", "label"]);

export async function GET(req: Request, { params }: { params: Promise<{ shipmentId: string }> }) {
  const { shipmentId } = await params;
  const type = new URL(req.url).searchParams.get("type") ?? "";

  try {
    await requireArenaMember();
    if (!TYPES.has(type)) {
      return NextResponse.json({ error: "type must be lr_copy, pod or label." }, { status: 400 });
    }

    const shipment = await prisma.shipment.findUnique({
      where: { id: shipmentId },
      select: {
        shipmentNumber: true,
        selectedVendorId: true,
        selectedCourierId: true,
        domesticCourierOrderId: true,
        domesticAwbNumber: true,
      },
    });
    if (!shipment || shipment.selectedVendorId !== "delipack") {
      return NextResponse.json({ error: "Not a Delipack shipment." }, { status: 404 });
    }
    const lrn = shipment.domesticAwbNumber?.trim();
    if (!lrn) return NextResponse.json({ error: "No LR has been booked yet." }, { status: 404 });

    const accountKey =
      splitAccountRef(shipment.domesticCourierOrderId).accountKey ??
      (isDelipackAccountKey(shipment.selectedCourierId) ? shipment.selectedCourierId : null);
    if (!accountKey) {
      return NextResponse.json({ error: "Cannot tell which Delipack account holds this LR." }, { status: 409 });
    }

    let file: { bytes: Uint8Array; contentType: string };
    if (type === "label") {
      const urls = findUrls(await labelUrls(accountKey, lrn, "std"));
      if (!urls.length) return NextResponse.json({ error: "Delipack returned no label." }, { status: 502 });
      file = await downloadUrl(accountKey, urls[0]);
    } else {
      const raw = type === "pod" ? await downloadDocument(accountKey, lrn, "LM_POD") : await lrCopy(accountKey, lrn);
      if (raw.contentType.includes("json") || raw.text.trimStart().startsWith("{")) {
        // Answered with a pointer rather than the file.
        const urls = findUrls(JSON.parse(raw.text));
        if (!urls.length) {
          return NextResponse.json(
            { error: `Delipack has no ${type === "pod" ? "proof of delivery" : "LR copy"} for LR ${lrn} yet.` },
            { status: 404 },
          );
        }
        file = await downloadUrl(accountKey, urls[0]);
      } else {
        file = { bytes: raw.bytes, contentType: raw.contentType.split(";")[0].trim() || "application/pdf" };
      }
    }

    const ext = file.contentType.includes("png") ? "png" : file.contentType.includes("jpeg") ? "jpg" : "pdf";
    const name = `${shipment.shipmentNumber}-${type}-${lrn}.${ext}`.replace(/[^\w.-]/g, "_");
    return new NextResponse(Buffer.from(file.bytes), {
      status: 200,
      headers: {
        "Content-Type": file.contentType,
        "Content-Disposition": `inline; filename="${name}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof ArenaForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    if (error instanceof DelipackApiError && error.status === 404) {
      return NextResponse.json({ error: "Delipack has no such document for this LR yet." }, { status: 404 });
    }
    Sentry.captureException(error, { extra: { shipmentId, type } });
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not fetch the document." },
      { status: 502 },
    );
  }
}
