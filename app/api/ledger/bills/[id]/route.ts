/**
 * GET /api/ledger/bills/[id]: one vendor bill with its lines and checks.
 * Behind the ledger lock (lib/ledger/access.server.ts), checked here.
 */

import * as Sentry from "@sentry/nextjs";

import { ledgerRouteGuard } from "@/lib/ledger/access.server";
import { getBillDetail } from "@/lib/ledger/vendorBills/queries.server";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const refused = await ledgerRouteGuard();
  if (refused) return refused;
  try {
    const detail = await getBillDetail((await ctx.params).id);
    if (!detail) return Response.json({ error: "Unknown bill." }, { status: 404 });
    return Response.json(detail, { headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
    Sentry.captureException(error, { tags: { location: "ledgerBillRoute" } });
    return Response.json({ error: "Could not load this." }, { status: 500 });
  }
}
