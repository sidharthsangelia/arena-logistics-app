import { LedgerGate } from "@/components/ledger/LedgerGate";
import { VendorsExplorer } from "@/components/ledger/vendors/VendorsExplorer";

export const metadata = { title: "Ledger: vendors" };

/** What we owe each vendor, and what sits in prepaid wallets (section 7). */
export default function LedgerVendorsPage() {
  return (
    <LedgerGate>
      <VendorsExplorer />
    </LedgerGate>
  );
}
