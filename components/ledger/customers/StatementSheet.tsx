"use client";

/**
 * One customer's statement: every bill, payment and wallet movement, newest
 * first, with a running balance. Plain words by default ("Billed", "Paid or
 * credited", "Owes us"); the Dr/Cr switch swaps in accountant's columns.
 *
 * Balance sign: credit minus debit. Above zero we hold their money (wallet);
 * below zero they owe us.
 */

import * as React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";

import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CUSTOMER_KIND_LABELS } from "@/lib/ledger/config";
import type { CustomerStatement } from "@/lib/ledger/customers.server";

import { istDate, rupeesExact } from "../format";
import { ledgerFetch } from "../ledgerFetch";

const DRCR_KEY = "ledger.showDrCr";
const DRCR_EVENT = "ledger-drcr";
// Used when storage is blocked (private window), so the switch still works
// for this visit.
let drCrMemory = false;

function readDrCr(): boolean {
  try {
    const v = window.localStorage.getItem(DRCR_KEY);
    return v == null ? drCrMemory : v === "1";
  } catch {
    return drCrMemory;
  }
}

function subscribeDrCr(cb: () => void): () => void {
  window.addEventListener("storage", cb);
  window.addEventListener(DRCR_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(DRCR_EVENT, cb);
  };
}

/** The Dr/Cr switch, remembered on this device. Plain words by default. */
export function useDrCr(): [boolean, (v: boolean) => void] {
  const on = React.useSyncExternalStore(subscribeDrCr, readDrCr, () => false);
  const set = (v: boolean) => {
    drCrMemory = v;
    try {
      window.localStorage.setItem(DRCR_KEY, v ? "1" : "0");
    } catch {
      // Not remembered beyond this visit.
    }
    window.dispatchEvent(new Event(DRCR_EVENT));
  };
  return [on, set];
}

export function balanceWords(balance: number, drCr: boolean): string {
  if (drCr) return `${rupeesExact(Math.abs(balance))} ${balance < 0 ? "Dr" : "Cr"}`;
  if (Math.abs(balance) < 0.005) return "Settled";
  return balance < 0 ? `Owes us ${rupeesExact(-balance)}` : `We hold ${rupeesExact(balance)}`;
}

export function StatementSheet({
  customerKey,
  name,
  onOpenChange,
}: {
  customerKey: string | null;
  name: string;
  onOpenChange: (open: boolean) => void;
}) {
  const [drCr, setDrCr] = useDrCr();
  const query = useQuery({
    queryKey: ["ledger-statement", customerKey],
    queryFn: ({ signal }) =>
      ledgerFetch<CustomerStatement>(`/api/ledger/statement?key=${encodeURIComponent(customerKey!)}`, signal),
    enabled: customerKey != null,
    staleTime: 15_000,
  });
  const s = query.data;

  return (
    <Sheet open={customerKey != null} onOpenChange={onOpenChange}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>{name}</SheetTitle>
          <SheetDescription className="flex h-5 items-center">
            {s ? (
              <span>
                {CUSTOMER_KIND_LABELS[s.kind]} · Balance: {balanceWords(s.closing, drCr)}
              </span>
            ) : (
              <Skeleton className="h-3 w-56" />
            )}
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-3 px-4 pb-6">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Switch id="drcr" checked={drCr} onCheckedChange={setDrCr} />
              <Label htmlFor="drcr" className="text-sm">
                Show Dr/Cr
              </Label>
            </div>
            {s?.orgId ? (
              <Link href={`/arena-dashboard/accounts/${s.orgId}`} className="text-sm underline-offset-2 hover:underline">
                Open account
              </Link>
            ) : null}
          </div>

          {query.isError ? <p className="text-sm text-destructive">{(query.error as Error).message}</p> : null}
          {s && s.skipped > 0 ? (
            <p className="text-xs text-muted-foreground">
              {s.skipped} old wallet adjustment{s.skipped === 1 ? "" : "s"} left out: the record does not say which way the money went.
            </p>
          ) : null}

          <div className="overflow-x-auto rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>What</TableHead>
                  <TableHead className="text-right">{drCr ? "Debit" : "Billed"}</TableHead>
                  <TableHead className="text-right">{drCr ? "Credit" : "Paid or credited"}</TableHead>
                  <TableHead className="text-right">Balance</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {!s ? (
                  Array.from({ length: 10 }).map((_, i) => (
                    <TableRow key={i} className="h-12">
                      <TableCell><Skeleton className="h-3.5 w-20" /></TableCell>
                      <TableCell><Skeleton className="h-3.5 w-40" /></TableCell>
                      <TableCell><Skeleton className="ml-auto h-3.5 w-16" /></TableCell>
                      <TableCell><Skeleton className="ml-auto h-3.5 w-16" /></TableCell>
                      <TableCell><Skeleton className="ml-auto h-3.5 w-20" /></TableCell>
                    </TableRow>
                  ))
                ) : s.lines.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="h-24 text-center text-sm text-muted-foreground">
                      Nothing billed or paid yet.
                    </TableCell>
                  </TableRow>
                ) : (
                  s.lines.map((l) => (
                    <TableRow key={l.id} className="h-12">
                      <TableCell className="whitespace-nowrap text-sm">{istDate(l.date)}</TableCell>
                      <TableCell className="max-w-[220px]">
                        <p className="truncate text-sm">{l.description}</p>
                        {l.reference ? (
                          l.href ? (
                            <Link href={l.href} className="block truncate font-mono text-xs text-muted-foreground hover:underline">
                              {l.reference}
                            </Link>
                          ) : (
                            <p className="truncate font-mono text-xs text-muted-foreground">{l.reference}</p>
                          )
                        ) : null}
                      </TableCell>
                      <TableCell className="text-right text-sm tabular-nums">{l.debit ? rupeesExact(l.debit) : ""}</TableCell>
                      <TableCell className="text-right text-sm tabular-nums">{l.credit ? rupeesExact(l.credit) : ""}</TableCell>
                      <TableCell
                        className={
                          l.balance < 0 && !drCr
                            ? "whitespace-nowrap text-right text-sm tabular-nums text-red-700 dark:text-red-400"
                            : "whitespace-nowrap text-right text-sm tabular-nums"
                        }
                      >
                        {balanceWords(l.balance, drCr)}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
