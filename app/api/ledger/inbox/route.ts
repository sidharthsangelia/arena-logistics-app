/**
 * GET /api/ledger/inbox: everything in the ledger waiting for a decision.
 * Behind the ledger lock (lib/ledger/access.server.ts), checked here.
 */

import * as Sentry from "@sentry/nextjs";

import { ledgerRouteGuard } from "@/lib/ledger/access.server";
import { getInbox } from "@/lib/ledger/vendorBills/queries.server";

export async function GET() {
  const refused = await ledgerRouteGuard();
  if (refused) return refused;
  try {
    return Response.json(await getInbox(), { headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
    Sentry.captureException(error, { tags: { location: "ledgerInboxRoute" } });
    return Response.json({ error: "Could not load this." }, { status: 500 });
  }
}
