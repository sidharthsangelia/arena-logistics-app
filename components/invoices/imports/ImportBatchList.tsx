/**
 * Every import, newest first. Server-rendered: nothing on it changes while it
 * is open except by navigating to an import.
 */

import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { ImportBatchListItem } from "@/lib/invoices/import/queries";

const STATUS: Record<string, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  DRAFT: { label: "In review", variant: "secondary" },
  ISSUING: { label: "Issuing", variant: "outline" },
  ISSUED: { label: "Issued", variant: "default" },
  FAILED: { label: "Needs attention", variant: "destructive" },
};

const HEADINGS = ["File", "Vendor", "Shipments", "Status", "Invoices", "Total", "Uploaded"];

function rupees(n: number) {
  return `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function date(iso: string) {
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  }).format(new Date(iso));
}

export function ImportBatchList({ batches }: { batches: ImportBatchListItem[] }) {
  return (
    <Card className="overflow-hidden py-0">
      <Table>
        <TableHeader>
          <TableRow>
            {HEADINGS.map((h) => (
              <TableHead key={h}>{h}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {batches.length === 0 ? (
            <TableRow>
              <TableCell colSpan={HEADINGS.length} className="py-10 text-center text-sm text-muted-foreground">
                No imports yet. Upload a vendor sheet above to start.
              </TableCell>
            </TableRow>
          ) : (
            batches.map((b) => {
              const status = STATUS[b.status] ?? STATUS.DRAFT!;
              return (
                <TableRow key={b.id}>
                  <TableCell className="max-w-[280px]">
                    <Link
                      href={`/arena-dashboard/invoices/imports/${b.id}`}
                      className="block truncate font-medium underline-offset-4 hover:underline"
                    >
                      {b.fileName}
                    </Link>
                  </TableCell>
                  <TableCell>{b.profileName}</TableCell>
                  <TableCell className="tabular-nums">{b.rowCount}</TableCell>
                  <TableCell>
                    <Badge variant={status.variant}>{status.label}</Badge>
                  </TableCell>
                  <TableCell className="tabular-nums text-sm">
                    {b.firstNumber ? `${b.firstNumber} to ${b.lastNumber}` : "None yet"}
                  </TableCell>
                  <TableCell className="tabular-nums">
                    {b.issuedCount > 0 ? rupees(b.issuedTotal) : "-"}
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {date(b.createdAt)}
                    {b.createdByName ? ` by ${b.createdByName}` : ""}
                  </TableCell>
                </TableRow>
              );
            })
          )}
        </TableBody>
      </Table>
    </Card>
  );
}

export function ImportBatchListSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <Card className="overflow-hidden py-0">
      <Table>
        <TableHeader>
          <TableRow>
            {HEADINGS.map((h) => (
              <TableHead key={h}>{h}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {Array.from({ length: rows }).map((_, i) => (
            <TableRow key={i}>
              {HEADINGS.map((h) => (
                <TableCell key={h}>
                  <Skeleton className="h-5 w-full max-w-[140px]" />
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
  );
}
