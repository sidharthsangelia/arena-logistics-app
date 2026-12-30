/**
 * GET /api/ledger/sales?from=&to=&line=&kind=&state=&vendor=&q=&page=&pageSize=&sort=&dir=&group=
 *
 * The admin ledger's Shipments tab: every sale in an IST date range with its
 * margin, filtered, sorted and paged, plus totals for the filtered set and an
 * optional roll-up by one slice. A GET for the same reason as the invoice feed
 * (app/api/invoices/feed/route.ts): filters move while a request is in flight,
 * and react-query aborts the stale ones.
 *
 * Behind the ledger lock (lib/ledger/access.server.ts), checked here and not
 * only on the page, because this URL can be fetched directly.
 */

import type { NextRequest } from "next/server";
import * as Sentry from "@sentry/nextjs";

import { ledgerRouteGuard } from "@/lib/ledger/access.server";
import { loadPnlRows } from "@/lib/ledger/pnl.server";
import { pageSales, parseSalesParams, rangeOf } from "@/lib/ledger/sales";

export async function GET(req: NextRequest) {
  const refused = await ledgerRouteGuard();
  if (refused) return refused;

  try {
    const params = parseSalesParams(req.nextUrl.searchParams);
    const { from, to } = rangeOf(params);
    const rows = await loadPnlRows(from, to);
    return Response.json(pageSales(rows, params), {
      headers: { "Cache-Control": "no-store, private" },
    });
  } catch (error) {
    Sentry.captureException(error, { tags: { location: "ledgerSalesRoute" } });
    return Response.json({ error: "Could not load sales." }, { status: 500 });
  }
}
