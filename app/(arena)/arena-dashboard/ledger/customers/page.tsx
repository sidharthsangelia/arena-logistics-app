import { LedgerGate } from "@/components/ledger/LedgerGate";
import { CustomersExplorer } from "@/components/ledger/customers/CustomersExplorer";

export const metadata = { title: "Ledger: customers" };

/** Every customer's balance, aging and statement (docs/adminLedger.md section 9). */
export default function LedgerCustomersPage() {
  return (
    <LedgerGate>
      <CustomersExplorer />
    </LedgerGate>
  );
}
