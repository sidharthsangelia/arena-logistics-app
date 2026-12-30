import { LedgerGate } from "@/components/ledger/LedgerGate";
import { InboxExplorer } from "@/components/ledger/inbox/InboxExplorer";

export const metadata = { title: "Ledger: inbox" };

/** Everything waiting for a decision (docs/adminLedger.md section 9, Inbox). */
export default function LedgerInboxPage() {
  return (
    <LedgerGate>
      <InboxExplorer />
    </LedgerGate>
  );
}
