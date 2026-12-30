/**
 * GET /api/ledger/export?from=YYYY-MM-DD&to=YYYY-MM-DD
 *
 * The ledger workbook for an IST date range (lib/ledger/export.server.ts).
 * Behind the ledger lock: this URL hands over every margin figure Arena has,
 * so it checks for itself rather than trusting the page that linked to it.
 */

import type { NextRequest } from "next/server";
import * as Sentry from "@sentry/nextjs";

import { ledgerRouteGuard } from "@/lib/ledger/access.server";
import { buildLedgerWorkbook } from "@/lib/ledger/export.server";
import { parseSalesParams, rangeOf } from "@/lib/ledger/sales";

export async function GET(req: NextRequest) {
  const refused = await ledgerRouteGuard();
  if (refused) return refused;

  try {
    const params = parseSalesParams(req.nextUrl.searchParams);
    const { from, to } = rangeOf(params);
    const buffer = await buildLedgerWorkbook({ from, to, fromKey: params.from, toKey: params.to });
    const filename = `arena-ledger_${params.from}_to_${params.to}.xlsx`;
    return new Response(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Content-Length": String(buffer.byteLength),
        "Cache-Control": "no-store, private",
      },
    });
  } catch (error) {
    Sentry.captureException(error, { tags: { location: "ledgerExportRoute" } });
    return Response.json({ error: "Could not build the workbook." }, { status: 500 });
  }
}
