import { LedgerGate } from "@/components/ledger/LedgerGate";
import { SalesExplorer } from "@/components/ledger/sales/SalesExplorer";
import { parseSalesParams } from "@/lib/ledger/sales";

export const metadata = { title: "Ledger: shipments" };

/**
 * Every sale with its margin (docs/adminLedger.md section 9, Shipments).
 * Filters come from the URL, so the overview can link in already filtered.
 */
export default async function LedgerShipmentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) if (typeof v === "string") qs.set(k, v);
  return (
    <LedgerGate>
      <SalesExplorer initial={parseSalesParams(qs)} />
    </LedgerGate>
  );
}
