import { redirect } from "next/navigation";

import { LedgerNav } from "@/components/ledger/LedgerNav";
import { LedgerLockButton } from "@/components/ledger/LedgerLockButton";
import { getLedgerAccess } from "@/lib/ledger/access.server";

export const metadata = { title: "Ledger" };

/**
 * The admin ledger (docs/adminLedger.md). Admin, allowlisted user and PIN; see
 * lib/ledger/access.server.ts. This layout turns away anyone not allowlisted
 * and holds the heading and tabs, which never wait on data. Each page wraps
 * itself in LedgerGate for the PIN, and each query checks again.
 */
export default async function LedgerLayout({ children }: { children: React.ReactNode }) {
  const access = await getLedgerAccess();
  if (access.state === "forbidden") redirect("/arena-dashboard");

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
      <div className="mb-4 flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">Ledger</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Gross margin: what customers paid us minus what vendors charge us, before office
            expenses. Beside the books in Tally, not instead of them.
          </p>
        </div>
        {access.state === "unlocked" ? <LedgerLockButton /> : null}
      </div>
      <LedgerNav />
      <div className="pt-6">{children}</div>
    </div>
  );
}
