import { LedgerGate } from "@/components/ledger/LedgerGate";
import { BankOverview } from "@/components/ledger/bank/BankOverview";

export const metadata = { title: "Ledger: bank and cash" };

/** Bank balances, cash, Razorpay and COD (docs/adminLedger.md section 8). */
export default function LedgerBankPage() {
  return (
    <LedgerGate>
      <BankOverview />
    </LedgerGate>
  );
}
