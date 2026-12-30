/**
 * GET /api/ledger/vendors/[id]: one vendor, its bills to pay, payments and wallet.
 * Behind the ledger lock (lib/ledger/access.server.ts), checked here.
 */

import * as Sentry from "@sentry/nextjs";

import { ledgerRouteGuard } from "@/lib/ledger/access.server";
import { getVendorDetail } from "@/lib/ledger/vendors.server";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const refused = await ledgerRouteGuard();
  if (refused) return refused;
  try {
    const detail = await getVendorDetail((await ctx.params).id);
    if (!detail) return Response.json({ error: "Unknown vendor." }, { status: 404 });
    return Response.json(detail, { headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
    Sentry.captureException(error, { tags: { location: "ledgerVendorRoute" } });
    return Response.json({ error: "Could not load this." }, { status: 500 });
  }
}
