/**
 * GET /api/ledger/statement?key=org:<id> | party:<id>
 *
 * One customer's statement: every bill, payment and wallet movement with a
 * running balance. Behind the ledger lock.
 */

import type { NextRequest } from "next/server";
import * as Sentry from "@sentry/nextjs";

import { ledgerRouteGuard } from "@/lib/ledger/access.server";
import { getCustomerStatement } from "@/lib/ledger/customers.server";

export async function GET(req: NextRequest) {
  const refused = await ledgerRouteGuard();
  if (refused) return refused;

  const key = req.nextUrl.searchParams.get("key")?.trim() ?? "";
  if (!/^(org|party):[A-Za-z0-9_-]{1,64}$/.test(key)) {
    return Response.json({ error: "Unknown customer." }, { status: 400 });
  }

  try {
    const statement = await getCustomerStatement(key);
    if (!statement) return Response.json({ error: "Unknown customer." }, { status: 404 });
    return Response.json(statement, { headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
    Sentry.captureException(error, { tags: { location: "ledgerStatementRoute" }, extra: { key } });
    return Response.json({ error: "Could not load the statement." }, { status: 500 });
  }
}
