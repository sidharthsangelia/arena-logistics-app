import Link from "next/link";
import { ArrowLeft } from "lucide-react";

import { Button } from "@/components/ui/button";

/** Fixed copy, shared with loading.tsx so nothing moves when the import loads. */
export function ImportHeading() {
  return (
    <>
      <Button asChild variant="ghost" size="sm" className="-ml-2 mb-2">
        <Link href="/arena-dashboard/invoices/imports">
          <ArrowLeft className="mr-2 h-4 w-4" />
          Bulk import
        </Link>
      </Button>
      <h1 className="mb-4 text-2xl font-bold tracking-tight v2:text-title v2:font-semibold v2:tracking-[-0.015em]">Import</h1>
    </>
  );
}
