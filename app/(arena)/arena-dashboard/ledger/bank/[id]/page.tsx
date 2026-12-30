import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";

import { prisma } from "@/utils/db";
import { LedgerGate } from "@/components/ledger/LedgerGate";
import { BankLinesView } from "@/components/ledger/bank/BankLinesView";
import { requireLedgerAccess } from "@/lib/ledger/access.server";
import { LEDGER_BASE_PATH } from "@/lib/ledger/config";

export const metadata = { title: "Ledger: bank account" };

export default async function LedgerBankAccountPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  return (
    <LedgerGate>
      <AccountPage id={id} status={sp.status === "UNMATCHED" ? "UNMATCHED" : "ALL"} />
    </LedgerGate>
  );
}

async function AccountPage({ id, status }: { id: string; status: "ALL" | "UNMATCHED" }) {
  await requireLedgerAccess();
  const a = await prisma.bankAccount.findUnique({ where: { id }, select: { name: true, bankName: true, last4: true, kind: true } });
  if (!a || a.kind !== "BANK") notFound();
  return (
    <div className="space-y-4">
      <Link href={`${LEDGER_BASE_PATH}/bank`} className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> Bank and cash
      </Link>
      <div>
        <h2 className="text-xl font-semibold">{a.name}</h2>
        <p className="text-sm text-muted-foreground">{[a.bankName, a.last4 ? `ending ${a.last4}` : null].filter(Boolean).join(", ")}</p>
      </div>
      <BankLinesView accountId={id} initialStatus={status} />
    </div>
  );
}
