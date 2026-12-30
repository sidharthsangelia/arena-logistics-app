import { LedgerGate } from "@/components/ledger/LedgerGate";
import { OverviewLayout } from "@/components/ledger/overview/OverviewPage";

export const metadata = { title: "Ledger" };

/** "Are we making money?" See docs/adminLedger.md section 9, Overview. */
export default function LedgerOverviewPage() {
  return (
    <LedgerGate>
      <OverviewLayout />
    </LedgerGate>
  );
}
