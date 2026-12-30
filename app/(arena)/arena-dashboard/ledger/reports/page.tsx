import { LedgerGate } from "@/components/ledger/LedgerGate";
import { ReportsPanel } from "@/components/ledger/reports/ReportsPanel";

export const metadata = { title: "Ledger: reports" };

/** Excel export for any date range (docs/adminLedger.md section 9, Reports). */
export default function LedgerReportsPage() {
  return (
    <LedgerGate>
      <ReportsPanel />
    </LedgerGate>
  );
}
