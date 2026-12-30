/**
 * GET /api/ledger/bank/lines/[id]/candidates
 * Records this bank line could settle: same amount, within 10 days, reference
 * hits first. Behind the ledger lock.
 */

import * as Sentry from "@sentry/nextjs";

import { ledgerRouteGuard } from "@/lib/ledger/access.server";
import { lineCandidates } from "@/lib/ledger/bank/bank.server";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const refused = await ledgerRouteGuard();
  if (refused) return refused;
  try {
    return Response.json(await lineCandidates((await ctx.params).id), { headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
    Sentry.captureException(error, { tags: { location: "ledgerBankCandidates" } });
    return Response.json({ error: "Could not load matches." }, { status: 500 });
  }
}
