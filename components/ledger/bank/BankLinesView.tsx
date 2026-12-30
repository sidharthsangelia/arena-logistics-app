"use client";

/**
 * One bank account's statement lines: what each was matched to, and the ones
 * still waiting. Click a line to match or explain it.
 */

import * as React from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Wand2 } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { autoMatchNowAction } from "@/actions/ledger/bank.action";
import type { BankLineRow } from "@/lib/ledger/bank/bank.server";
import { LINE_KIND_LABELS } from "@/lib/ledger/bank/match";
import { rangePresets, salesParamsToSearch } from "@/lib/ledger/sales";

import { istDate, rupeesExact } from "../format";
import { ledgerFetch } from "../ledgerFetch";
import { useBankInvalidate } from "./BankForms";
import { MatchSheet } from "./MatchSheet";

const STATUS: Record<BankLineRow["status"], string> = {
  UNMATCHED: "To match",
  AUTO_MATCHED: "Matched by the ledger",
  MATCHED: "Matched",
  IGNORED: "Not ledger money",
};

export function BankLinesView({ accountId, initialStatus }: { accountId: string; initialStatus: "ALL" | "UNMATCHED" }) {
  const presets = React.useMemo(() => {
    const p = rangePresets();
    return [p[3], p[2], p[0], p[1]];
  }, []);
  const [preset, setPreset] = React.useState(presets[0].key);
  const [status, setStatus] = React.useState(initialStatus);
  const [open, setOpen] = React.useState<BankLineRow | null>(null);
  const [pending, start] = React.useTransition();
  const invalidate = useBankInvalidate();
  const range = presets.find((p) => p.key === preset) ?? presets[0];

  const query = useQuery({
    queryKey: ["ledger-bank-lines", accountId, status, range.from, range.to],
    queryFn: ({ signal }) =>
      ledgerFetch<BankLineRow[]>(
        `/api/ledger/bank/${accountId}/lines?status=${status}&${salesParamsToSearch({ from: range.from, to: range.to })}`,
        signal,
      ),
    staleTime: 10_000,
    placeholderData: keepPreviousData,
  });
  const rows = query.data;
  const totals = React.useMemo(() => {
    const r = rows ?? [];
    return {
      in: r.filter((l) => l.amount > 0).reduce((s, l) => s + l.amount, 0),
      out: r.filter((l) => l.amount < 0).reduce((s, l) => s - l.amount, 0),
    };
  }, [rows]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={status} onValueChange={(v) => setStatus(v as "ALL" | "UNMATCHED")}>
          <SelectTrigger className="w-[170px]" aria-label="Show">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="UNMATCHED">Only to match</SelectItem>
            <SelectItem value="ALL">Every line</SelectItem>
          </SelectContent>
        </Select>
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
        <Button
          variant="outline"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await autoMatchNowAction(accountId);
              if (r.ok) {
                toast.success(r.message);
                invalidate();
              } else toast.error(r.message);
            })
          }
        >
          <Wand2 className="mr-2 h-4 w-4" />
          Match again
        </Button>
        <div className="ml-auto flex h-9 items-center gap-4 text-sm tabular-nums text-muted-foreground">
          {rows ? (
            <>
              <span>In {rupeesExact(totals.in)}</span>
              <span>Out {rupeesExact(totals.out)}</span>
            </>
          ) : (
            <Skeleton className="h-3.5 w-48" />
          )}
        </div>
      </div>
      {query.isError ? <p className="text-sm text-destructive">{(query.error as Error).message}</p> : null}

      <div className="overflow-x-auto rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Date</TableHead>
              <TableHead>Narration</TableHead>
              <TableHead className="text-right">In</TableHead>
              <TableHead className="text-right">Out</TableHead>
              <TableHead>What it is</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {!rows ? (
              Array.from({ length: 10 }).map((_, i) => (
                <TableRow key={i} className="h-12">
                  {Array.from({ length: 5 }).map((__, j) => (
                    <TableCell key={j}><Skeleton className="h-3.5 w-20" /></TableCell>
                  ))}
                </TableRow>
              ))
            ) : rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="h-24 text-center text-sm text-muted-foreground">
                  {status === "UNMATCHED" ? "Every line in this range is matched." : "No lines in this range. Upload a statement."}
                </TableCell>
              </TableRow>
            ) : (
              rows.map((l) => (
                <TableRow key={l.id} className="h-12 cursor-pointer hover:bg-muted/40" onClick={() => setOpen(l)}>
                  <TableCell className="whitespace-nowrap text-sm">{istDate(l.date)}</TableCell>
                  <TableCell className="max-w-[360px]">
                    <span className="block truncate text-sm">{l.description}</span>
                    {l.reference ? <span className="block truncate font-mono text-xs text-muted-foreground">{l.reference}</span> : null}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{l.amount > 0 ? rupeesExact(l.amount) : ""}</TableCell>
                  <TableCell className="text-right tabular-nums">{l.amount < 0 ? rupeesExact(-l.amount) : ""}</TableCell>
                  <TableCell>
                    {l.status === "UNMATCHED" ? (
                      <Badge variant="outline" className="border-amber-300 font-normal text-amber-800 dark:text-amber-300">
                        {STATUS.UNMATCHED}
                      </Badge>
                    ) : (
                      <span className="text-sm">
                        {l.status === "IGNORED" ? STATUS.IGNORED : LINE_KIND_LABELS[l.kind ?? "OTHER"]}
                        <span className="block text-xs text-muted-foreground">
                          {l.note ?? (l.status === "AUTO_MATCHED" ? STATUS.AUTO_MATCHED : "")}
                        </span>
                      </span>
                    )}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
      <MatchSheet line={open} onClose={() => setOpen(null)} />
    </div>
  );
}
