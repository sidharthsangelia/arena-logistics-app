import { LedgerGate } from "@/components/ledger/LedgerGate";
import { BillsExplorer } from "@/components/ledger/bills/BillsExplorer";

export const metadata = { title: "Ledger: vendor bills" };

/** Every vendor bill and its state (docs/adminLedger.md section 6). */
export default function LedgerBillsPage() {
  return (
    <LedgerGate>
      <BillsExplorer />
    </LedgerGate>
  );
}
