import { LedgerGate } from "@/components/ledger/LedgerGate";
import { BillUploadForm } from "@/components/ledger/bills/BillUploadForm";

export const metadata = { title: "Ledger: upload a bill" };

/** Upload a vendor bill: type the header, attach the file (section 6). */
export default function LedgerBillUploadPage() {
  return (
    <LedgerGate>
      <BillUploadForm />
    </LedgerGate>
  );
}
