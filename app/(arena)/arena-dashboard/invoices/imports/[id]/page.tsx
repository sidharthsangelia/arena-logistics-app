import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";

import { getArenaAuth } from "@/utils/arena-auth";
import { getImportBatchReview, listBatchInvoices } from "@/lib/invoices/import/queries";
import { ImportWorkspace } from "@/components/invoices/imports/ImportWorkspace";
import { ImportWorkspaceSkeleton } from "@/components/invoices/imports/ImportWorkspaceSkeleton";
import { ImportIssuedView } from "@/components/invoices/imports/ImportIssuedView";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

import { ImportHeading } from "./heading";

export const metadata = {
  title: "Review import",
};

/**
 * One bulk import: review it, then issue it; once issued, download its PDFs.
 * Admin-only, for the same reason as the rest of invoicing.
 */
export default async function ImportBatchPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { isArenaAdmin } = await getArenaAuth();
  if (!isArenaAdmin) redirect("/arena-dashboard");
  const { id } = await params;

  return (
    <div className="mx-auto max-w-7xl px-6 py-8 v2:max-w-none v2:lg:px-8">
      <ImportHeading />
      <Suspense fallback={<ImportWorkspaceSkeleton />}>
        <Batch id={id} />
      </Suspense>
    </div>
  );
}

async function Batch({ id }: { id: string }) {
  const review = await getImportBatchReview(id);
  if (!review) notFound();

  const created = new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  }).format(new Date(review.createdAt));

  const fileLine = (
    <p className="mb-6 text-sm text-muted-foreground">
      <span className="font-medium text-foreground">{review.fileName}</span>
      {` from ${review.profile.name}, ${review.rows.length} shipments, uploaded ${created}`}
      {review.createdByName ? ` by ${review.createdByName}` : ""}.
    </p>
  );

  if (review.status === "ISSUED") {
    const invoices = await listBatchInvoices(id);
    return (
      <>
        {fileLine}
        <ImportIssuedView
          batchId={id}
          invoices={invoices}
          summary={review.issued}
          initialPdf={review.pdf}
        />
      </>
    );
  }

  return (
    <>
      {fileLine}
      {review.status === "ISSUING" ? (
        <Alert className="mb-6">
          <AlertTitle>Being issued</AlertTitle>
          <AlertDescription>
            This import is being issued right now. Reload in a moment to see the
            invoices.
          </AlertDescription>
        </Alert>
      ) : null}
      <ImportWorkspace review={review} />
    </>
  );
}
