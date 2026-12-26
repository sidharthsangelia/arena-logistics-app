import { ImportWorkspaceSkeleton } from "@/components/invoices/imports/ImportWorkspaceSkeleton";

import { ImportHeading } from "./heading";

export default function Loading() {
  return (
    <div className="mx-auto max-w-7xl px-6 py-8 v2:max-w-none v2:lg:px-8">
      <ImportHeading />
      <ImportWorkspaceSkeleton />
    </div>
  );
}
