import { Suspense } from "react";
import { redirect } from "next/navigation";

import { getArenaAuth } from "@/utils/arena-auth";
import { listImportBatches, listImportProfiles } from "@/lib/invoices/import/queries";
import {
  ImportUploadCard,
  ImportUploadCardSkeleton,
} from "@/components/invoices/imports/ImportUploadCard";
import {
  ImportBatchList,
  ImportBatchListSkeleton,
} from "@/components/invoices/imports/ImportBatchList";

import { ImportsHeading } from "./heading";

export const metadata = {
  title: "Bulk invoice import",
};

/**
 * Bulk invoicing from a vendor's sheet. Admin-only: issuing here creates
 * numbered tax documents. proxy.ts already sends non-admins away from
 * /arena-dashboard/invoices; this check is not redundant with it, and every
 * action and route re-checks besides.
 */
export default async function InvoiceImportsPage() {
  const { isArenaAdmin } = await getArenaAuth();
  if (!isArenaAdmin) redirect("/arena-dashboard");

  return (
    <div className="mx-auto max-w-7xl px-6 py-8 v2:max-w-none v2:lg:px-8">
      <ImportsHeading />

      <div className="space-y-6">
        <Suspense fallback={<ImportUploadCardSkeleton />}>
          <Upload />
        </Suspense>

        <section className="space-y-3">
          <h2 className="text-base font-semibold">Imports</h2>
          <Suspense fallback={<ImportBatchListSkeleton />}>
            <Batches />
          </Suspense>
        </section>
      </div>
    </div>
  );
}

async function Upload() {
  const profiles = await listImportProfiles();
  return <ImportUploadCard profiles={profiles.map((p) => ({ id: p.id, name: p.name }))} />;
}

async function Batches() {
  return <ImportBatchList batches={await listImportBatches()} />;
}
