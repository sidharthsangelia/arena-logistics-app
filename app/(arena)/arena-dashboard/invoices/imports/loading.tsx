import { ImportUploadCardSkeleton } from "@/components/invoices/imports/ImportUploadCard";
import { ImportBatchListSkeleton } from "@/components/invoices/imports/ImportBatchList";

import { ImportsHeading } from "./heading";

/** The fixed copy as real text, skeletons only where the page waits on data. */
export default function Loading() {
  return (
    <div className="mx-auto max-w-7xl px-6 py-8 v2:max-w-none v2:lg:px-8">
      <ImportsHeading />
      <div className="space-y-6">
        <ImportUploadCardSkeleton />
        <section className="space-y-3">
          <h2 className="text-base font-semibold">Imports</h2>
          <ImportBatchListSkeleton />
        </section>
      </div>
    </div>
  );
}
