/**
 * POST /api/ledger/bank/statements   (multipart: accountId, file, mapping?)
 *
 * Reads a netbanking statement export into bank lines, skips rows already in
 * from an overlapping statement, and matches what it can (lib/ledger/bank).
 * A 422 with `headers` means the columns could not be guessed: the page asks
 * which is which and sends the mapping back.
 *
 * The file itself is NOT stored. A statement lists every transaction on the
 * account, and stored files sit behind shareable links. Only its fingerprint
 * is kept, so the same file is never read twice.
 */

import * as Sentry from "@sentry/nextjs";

import { ledgerRouteGuard } from "@/lib/ledger/access.server";
import { ledgerActor } from "@/lib/ledger/actor.server";
import { BankInputError, importStatement } from "@/lib/ledger/bank/bank.server";
import type { ColumnMapping } from "@/lib/ledger/bank/statement";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: Request) {
  const refused = await ledgerRouteGuard();
  if (refused) return refused;
  return Sentry.withScope(async (scope) => {
    scope.setTag("route", "ledgerBankStatement");
    try {
      const actor = await ledgerActor();
      const form = await req.formData().catch(() => null);
      const file = form?.get("file");
      const accountId = String(form?.get("accountId") ?? "");
      if (!accountId) return Response.json({ error: "Pick the account." }, { status: 400 });
      if (!(file instanceof File) || file.size === 0) return Response.json({ error: "Attach the statement." }, { status: 400 });
      let mapping: ColumnMapping | null = null;
      const raw = String(form?.get("mapping") ?? "");
      if (raw) {
        try {
          mapping = JSON.parse(raw) as ColumnMapping;
        } catch {
          mapping = null;
        }
      }
      const result = await importStatement({
        accountId,
        bytes: new Uint8Array(await file.arrayBuffer()),
        fileName: file.name,
        mapping,
        stored: null,
        actor,
      });
      return Response.json(result);
    } catch (error) {
      if (error instanceof BankInputError) {
        return Response.json({ error: error.message, headers: error.headers }, { status: 422 });
      }
      console.error("[ledgerBankStatement]", error);
      Sentry.captureException(error);
      return Response.json({ error: "Could not read the statement. Try again." }, { status: 500 });
    }
  });
}
