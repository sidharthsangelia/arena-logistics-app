/**
 * GET /api/ledger/customers
 *
 * Every customer's balance with us: owed (with aging), wallet held, billed and
 * received this financial year. Behind the ledger lock.
 */

import * as Sentry from "@sentry/nextjs";

import { ledgerRouteGuard } from "@/lib/ledger/access.server";
import { getCustomerBalances } from "@/lib/ledger/customers.server";

export async function GET() {
  const refused = await ledgerRouteGuard();
  if (refused) return refused;

  try {
    return Response.json(await getCustomerBalances(), {
      headers: { "Cache-Control": "no-store, private" },
    });
  } catch (error) {
    Sentry.captureException(error, { tags: { location: "ledgerCustomersRoute" } });
    return Response.json({ error: "Could not load customers." }, { status: 500 });
  }
}
