"use client";

/**
 * Every shipment as it will be invoiced, with what is wrong with it. Rows can
 * be left out of this run; a left-out row gets no number and can be imported
 * again later.
 */

import * as React from "react";
import { AlertCircle, AlertTriangle, ChevronDown, ChevronRight } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { DerivedBatch, DerivedRow } from "@/lib/invoices/import/derive";

import { rupees } from "./format";

type Filter = "all" | "errors" | "warnings" | "excluded";
const PAGE = 50;

export function ImportRowsPanel({
  derived,
  keyHeader,
  editable,
  onToggle,
  onExclude,
  onInclude,
}: {
  derived: DerivedBatch;
  keyHeader: string;
  editable: boolean;
  onToggle: (sheetRow: number, include: boolean) => void;
  onExclude: (rows: number[]) => void;
  onInclude: (rows: number[]) => void;
}) {
  const [filter, setFilter] = React.useState<Filter>("all");
  const [page, setPage] = React.useState(0);
  const [open, setOpen] = React.useState<number | null>(null);

  const rows = React.useMemo(() => {
    switch (filter) {
      case "errors":
        return derived.rows.filter((r) => !r.excluded && r.errors.length > 0);
      case "warnings":
        return derived.rows.filter((r) => !r.excluded && r.warnings.length > 0);
      case "excluded":
        return derived.rows.filter((r) => r.excluded);
      default:
        return derived.rows;
    }
  }, [derived.rows, filter]);

  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const current = Math.min(page, pages - 1);
  const shown = rows.slice(current * PAGE, current * PAGE + PAGE);
  const withErrors = derived.rows.filter((r) => !r.excluded && r.errors.length > 0);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          value={filter}
          onValueChange={(v) => {
            setFilter(v as Filter);
            setPage(0);
          }}
        >
          <TabsList>
            <TabsTrigger value="all">All {derived.counts.total}</TabsTrigger>
            <TabsTrigger value="errors">Problems {derived.counts.withErrors}</TabsTrigger>
            <TabsTrigger value="warnings">Warnings {derived.counts.withWarnings}</TabsTrigger>
            <TabsTrigger value="excluded">Left out {derived.counts.excluded}</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="flex gap-2">
          {withErrors.length > 0 ? (
            <Button
              size="sm"
              variant="outline"
              disabled={!editable}
              onClick={() => onExclude(withErrors.map((r) => r.sheetRow))}
            >
              Leave out {withErrors.length} with problems
            </Button>
          ) : null}
          {derived.counts.excluded > 0 ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={!editable}
              onClick={() => onInclude(derived.rows.filter((r) => r.excluded).map((r) => r.sheetRow))}
            >
              Include all again
            </Button>
          ) : null}
        </div>
      </div>

      <Card className="overflow-hidden py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10">
                <span className="sr-only">Include</span>
              </TableHead>
              <TableHead className="w-16">Row</TableHead>
              <TableHead>{keyHeader}</TableHead>
              <TableHead>Consignee</TableHead>
              <TableHead>Bill to</TableHead>
              <TableHead className="text-right">Vendor cost</TableHead>
              <TableHead className="text-right">Markup</TableHead>
              <TableHead className="text-right">Total</TableHead>
              <TableHead className="w-28">Checks</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.length === 0 ? (
              <TableRow>
                <TableCell colSpan={9} className="py-8 text-center text-sm text-muted-foreground">
                  Nothing here.
                </TableCell>
              </TableRow>
            ) : (
              shown.map((r) => (
                <RowLine
                  key={r.sheetRow}
                  row={r}
                  open={open === r.sheetRow}
                  editable={editable}
                  onOpen={() => setOpen(open === r.sheetRow ? null : r.sheetRow)}
                  onToggle={onToggle}
                />
              ))
            )}
          </TableBody>
        </Table>
      </Card>

      {pages > 1 ? (
        <div className="flex items-center justify-end gap-2 text-sm">
          <span className="text-muted-foreground tabular-nums">
            {current * PAGE + 1} to {Math.min(rows.length, current * PAGE + PAGE)} of {rows.length}
          </span>
          <Button size="sm" variant="outline" disabled={current === 0} onClick={() => setPage(current - 1)}>
            Previous
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={current >= pages - 1}
            onClick={() => setPage(current + 1)}
          >
            Next
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function RowLine({
  row: r,
  open,
  editable,
  onOpen,
  onToggle,
}: {
  row: DerivedRow;
  open: boolean;
  editable: boolean;
  onOpen: () => void;
  onToggle: (sheetRow: number, include: boolean) => void;
}) {
  return (
    <>
      <TableRow className={r.excluded ? "text-muted-foreground" : undefined}>
        <TableCell>
          <Checkbox
            checked={!r.excluded}
            disabled={!editable}
            aria-label={r.excluded ? `Include row ${r.sheetRow}` : `Leave out row ${r.sheetRow}`}
            onCheckedChange={(v) => onToggle(r.sheetRow, v === true)}
          />
        </TableCell>
        <TableCell className="tabular-nums">
          <button
            type="button"
            onClick={onOpen}
            className="inline-flex items-center gap-1 underline-offset-4 hover:underline"
            aria-expanded={open}
          >
            {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            {r.sheetRow}
          </button>
        </TableCell>
        <TableCell className="tabular-nums">{r.key ?? "-"}</TableCell>
        <TableCell className="max-w-[220px] truncate">{r.shipment.consignee ?? "-"}</TableCell>
        <TableCell className="max-w-[200px] truncate">{r.partyName ?? "-"}</TableCell>
        <TableCell className="text-right tabular-nums">{rupees(r.cost)}</TableCell>
        <TableCell className="text-right tabular-nums">{r.margin > 0 ? rupees(r.margin) : "-"}</TableCell>
        <TableCell className="text-right tabular-nums">{rupees(r.total)}</TableCell>
        <TableCell>
          {r.excluded ? (
            <Badge variant="outline">Left out</Badge>
          ) : r.errors.length > 0 ? (
            <Badge variant="destructive" className="gap-1">
              <AlertCircle className="h-3 w-3" />
              {r.errors.length} {r.errors.length === 1 ? "problem" : "problems"}
            </Badge>
          ) : r.warnings.length > 0 ? (
            <Badge variant="outline" className="gap-1 border-amber-500 text-amber-700 dark:text-amber-400">
              <AlertTriangle className="h-3 w-3" />
              {r.warnings.length === 1 ? "Warning" : `${r.warnings.length} warnings`}
            </Badge>
          ) : (
            <span className="text-sm text-muted-foreground">OK</span>
          )}
        </TableCell>
      </TableRow>
      {open ? (
        <TableRow className="bg-muted/40 hover:bg-muted/40">
          <TableCell />
          <TableCell colSpan={8} className="whitespace-normal py-3">
            <RowDetail row={r} />
          </TableCell>
        </TableRow>
      ) : null}
    </>
  );
}

function RowDetail({ row: r }: { row: DerivedRow }) {
  const s = r.shipment;
  const facts: Array<[string, string | null]> = [
    ["AWB", s.awb],
    ["Order ID", s.orderId],
    ["Route", s.origin && s.destination ? `${s.origin} to ${s.destination}` : s.origin ?? s.destination],
    ["Pieces", s.pieces !== null ? String(s.pieces) : null],
    ["Charg. wt.", s.chargeableWeightKg !== null ? `${s.chargeableWeightKg} kg` : null],
    ["Goods", s.goods],
    ["Shipper inv.", s.shipperInvoiceNo],
    ...r.details.map((d) => [d.label, d.value] as [string, string]),
  ];
  return (
    <div className="grid gap-4 text-sm lg:grid-cols-[1fr_1fr]">
      <div className="space-y-2">
        {[...r.errors.map((m) => ["error", m]), ...r.warnings.map((m) => ["warning", m])].map(
          ([kind, message], i) => (
            <p
              key={i}
              className={
                kind === "error" ? "text-destructive" : "text-amber-700 dark:text-amber-400"
              }
            >
              {message}
            </p>
          ),
        )}
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          {facts
            .filter(([, v]) => v)
            .map(([k, v]) => (
              <React.Fragment key={k}>
                <dt className="text-muted-foreground">{k}</dt>
                <dd className="break-words">{v}</dd>
              </React.Fragment>
            ))}
        </dl>
      </div>
      <table className="w-full text-sm">
        <thead className="text-muted-foreground">
          <tr>
            <th className="pb-1 text-left font-normal">Charge on the invoice</th>
            <th className="pb-1 text-right font-normal">Cost</th>
            <th className="pb-1 text-right font-normal">Markup</th>
            <th className="pb-1 text-right font-normal">Billed</th>
          </tr>
        </thead>
        <tbody>
          {r.charges.map((c) => (
            <tr key={c.label}>
              <td className="py-0.5">
                {c.label}
                {c.headers.length > 1 || c.headers[0] !== c.label ? (
                  <span className="text-xs text-muted-foreground"> ({c.headers.join(" + ")})</span>
                ) : null}
              </td>
              <td className="text-right tabular-nums">{rupees(c.cost)}</td>
              <td className="text-right tabular-nums">{c.margin > 0 ? rupees(c.margin) : "-"}</td>
              <td className="text-right tabular-nums">{rupees(c.amount)}</td>
            </tr>
          ))}
          <tr className="border-t">
            <td className="pt-1">GST 18% (about)</td>
            <td />
            <td />
            <td className="pt-1 text-right tabular-nums">{rupees(r.gst)}</td>
          </tr>
          <tr className="font-medium">
            <td>Total</td>
            <td />
            <td />
            <td className="text-right tabular-nums">{rupees(r.total)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
