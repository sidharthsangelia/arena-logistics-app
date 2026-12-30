import { ReportsPanel } from "@/components/ledger/reports/ReportsPanel";

/** Nothing on this page waits for data; the loading state is the page, inert. */
export default function Loading() {
  return <ReportsPanel skeleton />;
}
