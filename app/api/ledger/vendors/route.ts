/**
 * GET /api/ledger/vendors: every vendor with what we owe or hold.
 * Behind the ledger lock (lib/ledger/access.server.ts), checked here.
 */

import * as Sentry from "@sentry/nextjs";

import { ledgerRouteGuard } from "@/lib/ledger/access.server";
import { listVendorSummaries, vendorTotals } from "@/lib/ledger/vendors.server";

export async function GET() {
  const refused = await ledgerRouteGuard();
  if (refused) return refused;
  try {
    const vendors = await listVendorSummaries();
    return Response.json({ vendors, totals: vendorTotals(vendors) }, { headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
    Sentry.captureException(error, { tags: { location: "ledgerVendorsRoute" } });
    return Response.json({ error: "Could not load this." }, { status: 500 });
  }
}
