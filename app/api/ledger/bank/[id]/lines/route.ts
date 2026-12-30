/**
 * GET /api/ledger/bank/[id]/lines?status=ALL|UNMATCHED&from=&to=
 * One account's statement lines in an IST date range. Behind the ledger lock.
 */

import type { NextRequest } from "next/server";
import * as Sentry from "@sentry/nextjs";

import { ledgerRouteGuard } from "@/lib/ledger/access.server";
import { listAccountLines } from "@/lib/ledger/bank/bank.server";
import { parseSalesParams, rangeOf } from "@/lib/ledger/sales";

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const refused = await ledgerRouteGuard();
  if (refused) return refused;
  try {
    const { id } = await ctx.params;
    const sp = req.nextUrl.searchParams;
    const range = rangeOf(parseSalesParams(sp));
    const status = sp.get("status") === "UNMATCHED" ? "UNMATCHED" : "ALL";
    return Response.json(await listAccountLines(id, { status, ...range }), { headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
    Sentry.captureException(error, { tags: { location: "ledgerBankLines" } });
    return Response.json({ error: "Could not load the lines." }, { status: 500 });
  }
}
