/**
 * GET /api/ledger/bank: bank balances, cash in hand, Razorpay money on the way
 * and fees, COD on the way and owed to customers, and the learned rules.
 * Behind the ledger lock.
 */

import * as Sentry from "@sentry/nextjs";

import { prisma } from "@/utils/db";
import { ledgerRouteGuard } from "@/lib/ledger/access.server";
import { getMoneyPositions } from "@/lib/ledger/bank/bank.server";

export async function GET() {
  const refused = await ledgerRouteGuard();
  if (refused) return refused;
  try {
    const [positions, rules] = await Promise.all([
      getMoneyPositions(),
      prisma.bankMatchRule.findMany({
        orderBy: [{ active: "desc" }, { hits: "desc" }],
        select: { id: true, contains: true, direction: true, kind: true, partyId: true, note: true, active: true, hits: true, bankAccountId: true },
      }),
    ]);
    return Response.json({ positions, rules }, { headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
    Sentry.captureException(error, { tags: { location: "ledgerBankRoute" } });
    return Response.json({ error: "Could not load the bank." }, { status: 500 });
  }
}
