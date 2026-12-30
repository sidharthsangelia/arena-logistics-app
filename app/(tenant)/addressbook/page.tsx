import { Suspense } from "react";
import { notFound } from "next/navigation";

import { getCurrentOrg } from "@/actions/book/getOrgs";
import { AddressBookManager } from "@/components/address/AddressBookManager";
import { ADDRESS_BOOK_PAGE, AddressBookHeading, AddressBookSkeleton } from "./parts";

export const metadata = {
  title: "Address book",
};

// The heading is static copy, so it is rendered directly and reaches the browser
// on the first flush. Only the manager needs the org resolved, so only it waits.
export default function AddressBookPage() {
  return (
    <div className={ADDRESS_BOOK_PAGE}>
      <AddressBookHeading />
      <Suspense fallback={<AddressBookSkeleton />}>
        <AddressBookPanel />
      </Suspense>
    </div>
  );
}

async function AddressBookPanel() {
  const org = await getCurrentOrg();

  // Business Associates manage addresses per client, from the client's page.
  // They have no org-wide address book, so this route isn't for them.
  if (org.isBusinessAssociate) notFound();

  return <AddressBookManager party={{ partyType: "ORG", orgId: org.id }} />;
}

