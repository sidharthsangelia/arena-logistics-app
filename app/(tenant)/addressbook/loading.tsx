import { ADDRESS_BOOK_PAGE, AddressBookHeading, AddressBookSkeleton } from "./parts";

// Same frame as the page: the real heading, skeletons only for the addresses.
export default function AddressBookLoading() {
  return (
    <div className={ADDRESS_BOOK_PAGE}>
      <AddressBookHeading />
      <AddressBookSkeleton />
    </div>
  );
}
