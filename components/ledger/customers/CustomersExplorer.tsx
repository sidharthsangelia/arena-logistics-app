"use client";

/**
 * The Customers tab: every customer's balance with us. Owed to us with aging,
 * money we hold in their wallet, and what was billed and received this
 * financial year. Click a name for the statement.
 *
 * One request returns every customer (a few hundred at most), so search,
 * filters, sorting and paging happen here without another round trip.
 */

import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  AGING_BUCKETS,
  CUSTOMER_KINDS,
  CUSTOMER_KIND_LABELS,
  LATE_AFTER_DAYS,
  type CustomerKind,
} from "@/lib/ledger/config";
import type { CustomerBalanceRow, CustomerBalanceSummary } from "@/lib/ledger/customers.server";

import { KpiCard } from "../KpiCard";
import { istDate, rupees, rupeesExact } from "../format";
import { ledgerFetch } from "../ledgerFetch";
import { StatementSheet } from "./StatementSheet";

const PAGE = 25;
const SORTS = {
  owed: { label: "Most owed", fn: (a: CustomerBalanceRow, b: CustomerBalanceRow) => b.owed - a.owed },
  late: { label: "Longest owed", fn: (a: CustomerBalanceRow, b: CustomerBalanceRow) => (b.oldestOwedDays ?? -1) - (a.oldestOwedDays ?? -1) },
  cod: { label: "Most COD to pay", fn: (a: CustomerBalanceRow, b: CustomerBalanceRow) => b.codOwed - a.codOwed },
  billed: { label: "Most billed this year", fn: (a: CustomerBalanceRow, b: CustomerBalanceRow) => b.billedFy - a.billedFy },
  wallet: { label: "Largest wallet", fn: (a: CustomerBalanceRow, b: CustomerBalanceRow) => b.walletBalance - a.walletBalance },
  name: { label: "Name", fn: (a: CustomerBalanceRow, b: CustomerBalanceRow) => a.name.localeCompare(b.name) },
} as const;
type SortKey = keyof typeof SORTS;

const CARD_LABELS = ["Owed to us", `Owed for over ${LATE_AFTER_DAYS} days`, "Wallets we hold", "Customers owing"];
const COLS = ["Owed to us", ...AGING_BUCKETS.map((b) => b.label), "Wallet", "COD to pay them", "Billed this FY", "Received this FY"];

/** `skeleton` draws the empty frame only, for loading.tsx: no request is made. */
export function CustomersExplorer({ skeleton = false }: { skeleton?: boolean }) {
  const [q, setQ] = React.useState("");
  const [kind, setKind] = React.useState<CustomerKind | "ALL">("ALL");
  const [show, setShow] = React.useState<"owing" | "all">("owing");
  const [sort, setSort] = React.useState<SortKey>("owed");
  const [page, setPage] = React.useState(1);
  const [open, setOpen] = React.useState<{ key: string; name: string } | null>(null);
  // Any filter change goes back to page 1, in the handler rather than an effect.
  const refilter =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      set(v);
      setPage(1);
    };

  const query = useQuery({
    queryKey: ["ledger-customers"],
    queryFn: ({ signal }) => ledgerFetch<CustomerBalanceSummary>("/api/ledger/customers", signal),
    staleTime: 15_000,
    enabled: !skeleton,
  });
  const d = query.data;

  const rows = React.useMemo(() => {
    if (!d) return [];
    const needle = q.trim().toLowerCase();
    return d.rows
      .filter((r) => (show === "owing" ? r.owed > 0 : true))
      .filter((r) => (kind === "ALL" ? true : r.kind === kind))
      .filter((r) => (needle ? r.name.toLowerCase().includes(needle) : true))
      .sort(SORTS[sort].fn);
  }, [d, q, kind, show, sort]);
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE));
  const current = Math.min(page, pageCount);
  const visible = rows.slice((current - 1) * PAGE, current * PAGE);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard label={CARD_LABELS[0]} loading={!d} value={rupees(d?.totals.owed)} note="Pay at hub, unpaid invoices" />
        <KpiCard
          label={CARD_LABELS[1]}
          loading={!d}
          value={rupees(d?.totals.late)}
          tone={(d?.totals.late ?? 0) > 0 ? "bad" : "default"}
          note={`Over 90 days: ${rupees(d?.totals.aging.d90)}`}
        />
        <KpiCard label={CARD_LABELS[2]} loading={!d} value={rupees(d?.totals.walletHeld)} note="Prepaid, not yet spent" />
        <KpiCard
          label={CARD_LABELS[3]}
          loading={!d}
          value={String(d?.totals.customersOwing ?? 0)}
          note={d ? `Financial year from ${istDate(d.fyStart)}` : ""}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input placeholder="Customer name" className="pl-8" value={q} onChange={(e) => refilter(setQ)(e.target.value)} />
        </div>
        <Select value={show} onValueChange={(v) => refilter(setShow)(v as "owing" | "all")}>
          <SelectTrigger className="w-[190px]" aria-label="Show">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="owing">Only those owing us</SelectItem>
            <SelectItem value="all">Every customer</SelectItem>
          </SelectContent>
        </Select>
        <Select value={kind} onValueChange={(v) => refilter(setKind)(v as CustomerKind | "ALL")}>
          <SelectTrigger className="w-[180px]" aria-label="Customer type">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All customers</SelectItem>
            {CUSTOMER_KINDS.map((k) => (
              <SelectItem key={k} value={k}>
                {CUSTOMER_KIND_LABELS[k]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={sort} onValueChange={(v) => refilter(setSort)(v as SortKey)}>
          <SelectTrigger className="w-[190px]" aria-label="Sort">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(Object.keys(SORTS) as SortKey[]).map((k) => (
              <SelectItem key={k} value={k}>
                {SORTS[k].label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {query.isError ? <p className="text-sm text-destructive">{(query.error as Error).message}</p> : null}

      <div className="overflow-x-auto rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Customer</TableHead>
              {COLS.map((c) => (
                <TableHead key={c} className="whitespace-nowrap text-right">
                  {c}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {!d ? (
              Array.from({ length: 10 }).map((_, i) => (
                <TableRow key={i} className="h-12">
                  <TableCell><Skeleton className="h-3.5 w-40" /></TableCell>
                  {COLS.map((c) => (
                    <TableCell key={c}><Skeleton className="ml-auto h-3.5 w-14" /></TableCell>
                  ))}
                </TableRow>
              ))
            ) : visible.length === 0 ? (
              <TableRow>
                <TableCell colSpan={COLS.length + 1} className="h-24 text-center text-sm text-muted-foreground">
                  {show === "owing" ? "Nobody owes us anything right now." : "No customers match."}
                </TableCell>
              </TableRow>
            ) : (
              visible.map((r) => (
                <TableRow key={r.key} className="h-12">
                  <TableCell className="max-w-[240px]">
                    <button
                      type="button"
                      className="block max-w-full truncate text-left text-sm font-medium underline-offset-2 hover:underline"
                      onClick={() => setOpen({ key: r.key, name: r.name })}
                    >
                      {r.name}
                    </button>
                    <span className="text-xs text-muted-foreground">{CUSTOMER_KIND_LABELS[r.kind]}</span>
                  </TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{r.owed ? rupeesExact(r.owed) : ""}</TableCell>
                  {AGING_BUCKETS.map((b) => (
                    <TableCell
                      key={b.key}
                      className={
                        b.min > LATE_AFTER_DAYS && r.aging[b.key] > 0
                          ? "text-right tabular-nums text-red-700 dark:text-red-400"
                          : "text-right tabular-nums text-muted-foreground"
                      }
                    >
                      {r.aging[b.key] ? rupeesExact(r.aging[b.key]) : ""}
                    </TableCell>
                  ))}
                  <TableCell className="text-right tabular-nums">{r.walletBalance ? rupeesExact(r.walletBalance) : ""}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.codOwed ? rupeesExact(r.codOwed) : ""}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.billedFy ? rupeesExact(r.billedFy) : ""}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.receivedFy ? rupeesExact(r.receivedFy) : ""}</TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <div className="flex h-9 items-center justify-between text-sm text-muted-foreground">
        <div>{d ? `${rows.length} customer${rows.length === 1 ? "" : "s"}` : <Skeleton className="h-3 w-24" />}</div>
        <div className="flex items-center gap-2">
          <span>
            Page {current} of {pageCount}
          </span>
          <Button variant="outline" size="sm" disabled={current <= 1} onClick={() => setPage(current - 1)}>
            Previous
          </Button>
          <Button variant="outline" size="sm" disabled={current >= pageCount} onClick={() => setPage(current + 1)}>
            Next
          </Button>
        </div>
      </div>

      <StatementSheet customerKey={open?.key ?? null} name={open?.name ?? ""} onOpenChange={(o) => !o && setOpen(null)} />
    </div>
  );
}
