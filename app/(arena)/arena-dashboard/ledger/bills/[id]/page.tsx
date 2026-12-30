import { LedgerGate } from "@/components/ledger/LedgerGate";
import { BillReview } from "@/components/ledger/bills/BillReview";

export const metadata = { title: "Ledger: vendor bill" };

/** One vendor bill: header, checks and lines (section 6). */
export default async function LedgerBillPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <LedgerGate>
      <BillReview id={id} />
    </LedgerGate>
  );
}
