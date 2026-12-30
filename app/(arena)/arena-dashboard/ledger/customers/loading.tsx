import { CustomersExplorer } from "@/components/ledger/customers/CustomersExplorer";

/** The same frame as the page, figures as skeletons, no request made. */
export default function Loading() {
  return <CustomersExplorer skeleton />;
}
