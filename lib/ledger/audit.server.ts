/**
 * lib/ledger/audit.server.ts
 *
 * Every change a person makes in the ledger, with before and after values
 * (docs/adminLedger.md section 4, LedgerAuditLog). Written inside the same
 * transaction as the change, so a change without its record cannot exist.
 */

import "server-only";

import type { Prisma } from "@/generated/prisma";

type Tx = Prisma.TransactionClient;

export async function audit(
  tx: Tx,
  p: {
    entity: string;
    entityId: string;
    action: string;
    before?: unknown;
    after?: unknown;
    userId?: string | null;
    userName?: string | null;
  },
): Promise<void> {
  const json = (v: unknown) =>
    v === undefined ? undefined : (JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue);
  await tx.ledgerAuditLog.create({
    data: {
      entity: p.entity,
      entityId: p.entityId,
      action: p.action,
      before: json(p.before),
      after: json(p.after),
      userId: p.userId ?? null,
      userName: p.userName ?? null,
    },
  });
}
