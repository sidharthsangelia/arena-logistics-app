import Link from "next/link";
import { ArrowLeft } from "lucide-react";

import { Button } from "@/components/ui/button";

/**
 * The page's fixed copy, shared by page.tsx and loading.tsx so the two render
 * the same text in the same place and nothing shifts when data arrives.
 */
export function ImportsHeading() {
  return (
    <>
      <Button asChild variant="ghost" size="sm" className="-ml-2 mb-2">
        <Link href="/arena-dashboard/invoices">
          <ArrowLeft className="mr-2 h-4 w-4" />
          Invoices
        </Link>
      </Button>
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight v2:text-title v2:font-semibold v2:tracking-[-0.015em]">Bulk import</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          Upload a vendor&apos;s shipment sheet, choose which customer each block of
          rows is billed to and the markup on each charge, then issue one invoice
          per shipment in a single run. PDFs are made when you download them.
        </p>
      </div>
    </>
  );
}
