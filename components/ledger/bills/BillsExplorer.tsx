"use client";

/**
 * The Vendor bills tab: every bill in a date range, its state, and how many of
 * its lines still wait in the Inbox. Upload is one button away.
 */

import * as React from "react";
import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Upload } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LEDGER_BASE_PATH } from "@/lib/ledger/config";
import { rangePresets, salesParamsToSearch } from "@/lib/ledger/sales";
import type { BillListRow } from "@/lib/ledger/vendorBills/queries.server";
import { BILL_STATUS_LABELS, BILL_TYPE_LABELS, PAID_FROM_LABELS, type BillStatus } from "@/lib/ledger/vendorBills/rules";

import { istDate, rupeesExact } from "../format";
import { ledgerFetch } from "../ledgerFetch";

const COLS = ["Date", "Vendor", "Bill", "Total", "Paid from", "Lines", "State"];

export function BillStatusBadge({ status }: { status: BillStatus }) {
  return (
    <Badge
      variant="outline"
      className={
        status === "NEEDS_REVIEW"
          ? "border-amber-300 font-normal text-amber-800 dark:text-amber-300"
          : status === "VOID" || status === "READING"
            ? "font-normal text-muted-foreground"
            : "font-normal"
      }
    >
      {BILL_STATUS_LABELS[status]}
    </Badge>
  );
}

export function BillsExplorer({ skeleton = false }: { skeleton?: boolean }) {
  const presets = React.useMemo(() => {
    const p = rangePresets();
    return [p[3], p[0], p[1], p[2]]; // financial year first: bills arrive late
  }, []);
  const [preset, setPreset] = React.useState(presets[0].key);
  const [vendor, setVendor] = React.useState("ALL");
  const [status, setStatus] = React.useState<BillStatus | "ALL">("ALL");
  const range = presets.find((p) => p.key === preset) ?? presets[0];

  const query = useQuery({
    queryKey: ["ledger-bills", range.from, range.to],
    queryFn: ({ signal }) => ledgerFetch<BillListRow[]>(`/api/ledger/bills?${salesParamsToSearch({ from: range.from, to: range.to })}`, signal),
    staleTime: 10_000,
    placeholderData: keepPreviousData,
    enabled: !skeleton,
  });
  const all = query.data;
  const vendors = React.useMemo(
    () => [...new Map((all ?? []).map((b) => [b.vendorId, b.vendorName])).entries()].sort((a, b) => a[1].localeCompare(b[1])),
    [all],
  );
  const rows = (all ?? []).filter((b) => (vendor === "ALL" || b.vendorId === vendor) && (status === "ALL" || b.status === status));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={preset} onValueChange={setPreset}>
          <SelectTrigger className="w-[190px]" aria-label="Date range">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {presets.map((p) => (
              <SelectItem key={p.key} value={p.key}>
                {p.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={vendor} onValueChange={setVendor}>
          <SelectTrigger className="w-[170px]" aria-label="Vendor">
            <SelectValue placeholder="All vendors" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All vendors</SelectItem>
            {vendors.map(([id, name]) => (
              <SelectItem key={id} value={id}>
                {name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={status} onValueChange={(v) => setStatus(v as BillStatus | "ALL")}>
          <SelectTrigger className="w-[160px]" aria-label="State">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">Any state</SelectItem>
            {(Object.keys(BILL_STATUS_LABELS) as BillStatus[]).map((s) => (
              <SelectItem key={s} value={s}>
                {BILL_STATUS_LABELS[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button asChild className="ml-auto" disabled={skeleton}>
          <Link href={`${LEDGER_BASE_PATH}/bills/new`}>
            <Upload className="mr-2 h-4 w-4" />
            Upload a bill
          </Link>
        </Button>
      </div>
      {query.isError ? <p className="text-sm text-destructive">{(query.error as Error).message}</p> : null}

      <div className="overflow-x-auto rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              {COLS.map((c, i) => (
                <TableHead key={c} className={i === 3 || i === 5 ? "text-right" : undefined}>
                  {c}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {!all ? (
              Array.from({ length: 8 }).map((_, i) => (
                <TableRow key={i} className="h-12">
                  {COLS.map((c) => (
                    <TableCell key={c}><Skeleton className="h-3.5 w-20" /></TableCell>
                  ))}
                </TableRow>
              ))
            ) : rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={COLS.length} className="h-24 text-center text-sm text-muted-foreground">
                  No bills in this range yet.
                </TableCell>
              </TableRow>
            ) : (
              rows.map((b) => (
                <TableRow key={b.id} className="h-12">
                  <TableCell className="whitespace-nowrap text-sm">{istDate(b.billDate)}</TableCell>
                  <TableCell className="text-sm">{b.vendorName}</TableCell>
                  <TableCell>
                    <Link href={`${LEDGER_BASE_PATH}/bills/${b.id}`} className="font-mono text-xs font-medium hover:underline">
                      {b.billNumber}
                    </Link>
                    <span className="block text-xs text-muted-foreground">{BILL_TYPE_LABELS[b.type]}</span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{rupeesExact(b.billTotal)}</TableCell>
                  <TableCell className="text-sm">{PAID_FROM_LABELS[b.paidFrom as keyof typeof PAID_FROM_LABELS]}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {b.lines}
                    {b.openLines ? <span className="block text-xs text-amber-800 dark:text-amber-300">{b.openLines} open</span> : null}
                  </TableCell>
                  <TableCell>
                    <BillStatusBadge status={b.status} />
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
