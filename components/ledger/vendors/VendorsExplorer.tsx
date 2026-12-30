"use client";

/**
 * The Vendors tab: who we owe and what sits in prepaid wallets. Credit vendors
 * show owed, due this week and overdue; prepaid ones the wallet balance, how
 * much of it is still estimated, and the last portal check.
 */

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";

import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LEDGER_BASE_PATH } from "@/lib/ledger/config";
import type { VendorSummary, VendorTotals } from "@/lib/ledger/vendors.server";

import { KpiCard } from "../KpiCard";
import { istDate, rupees, rupeesExact } from "../format";
import { ledgerFetch } from "../ledgerFetch";

const CARDS = ["We owe credit vendors", "Due in the next 7 days", "Overdue", "In prepaid wallets"];
const COLS = ["Pays by", "Owed or balance", "Due in 7 days", "Overdue", "Waiting"];

export function useVendors(enabled = true) {
  return useQuery({
    queryKey: ["ledger-vendors"],
    queryFn: ({ signal }) => ledgerFetch<{ vendors: VendorSummary[]; totals: VendorTotals }>("/api/ledger/vendors", signal),
    staleTime: 15_000,
    enabled,
  });
}

export function VendorsExplorer({ skeleton = false }: { skeleton?: boolean }) {
  const query = useVendors(!skeleton);
  const d = query.data;
  const t = d?.totals;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard label={CARDS[0]} loading={!d} value={rupees(t?.owedToCredit)} note="Posted bills less payments and TDS" />
        <KpiCard label={CARDS[1]} loading={!d} value={rupees(t?.dueIn7Days)} note="Unpaid bills falling due" />
        <KpiCard label={CARDS[2]} loading={!d} value={rupees(t?.overdue)} tone={(t?.overdue ?? 0) > 0 ? "bad" : "default"} note="Past their due date" />
        <KpiCard
          label={CARDS[3]}
          loading={!d}
          value={rupees(t?.walletsHeld)}
          note={t && t.lowWallets.length ? `${t.lowWallets.length} running low` : "None running low"}
        />
      </div>
      {query.isError ? <p className="text-sm text-destructive">{(query.error as Error).message}</p> : null}

      <div className="overflow-x-auto rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Vendor</TableHead>
              {COLS.map((c, i) => (
                <TableHead key={c} className={i === 0 ? undefined : "text-right"}>
                  {c}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {!d
              ? Array.from({ length: 6 }).map((_, i) => (
                  <TableRow key={i} className="h-14">
                    <TableCell><Skeleton className="h-3.5 w-32" /></TableCell>
                    <TableCell><Skeleton className="h-5 w-16" /></TableCell>
                    {COLS.slice(1).map((c) => (
                      <TableCell key={c}><Skeleton className="ml-auto h-3.5 w-16" /></TableCell>
                    ))}
                  </TableRow>
                ))
              : d.vendors.map((v) => {
                  const waiting = v.openLines + v.billsInReview;
                  return (
                    <TableRow key={v.id} className="h-14">
                      <TableCell>
                        <Link href={`${LEDGER_BASE_PATH}/vendors/${v.id}`} className="text-sm font-medium underline-offset-2 hover:underline">
                          {v.name}
                        </Link>
                        {!v.active ? <span className="ml-2 text-xs text-muted-foreground">Inactive</span> : null}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="font-normal">
                          {v.paymentMode === "PREPAID" ? "Prepaid wallet" : `Credit, ${v.paymentTermsDays} days`}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {v.wallet ? (
                          v.wallet.since ? (
                            <span className={v.wallet.lowBalance ? "text-red-700 dark:text-red-400" : undefined}>
                              {rupeesExact(v.wallet.balance)}
                              {v.wallet.lastCheck ? (
                                <span className="block text-xs text-muted-foreground">
                                  Portal {rupeesExact(v.wallet.lastCheck.portalBalance)} on {istDate(v.wallet.lastCheck.checkedAt)}
                                </span>
                              ) : null}
                            </span>
                          ) : (
                            <span className="text-xs text-muted-foreground">Set an opening balance</span>
                          )
                        ) : (
                          rupeesExact(v.credit?.owed ?? 0)
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{v.credit?.dueIn7Days ? rupeesExact(v.credit.dueIn7Days) : ""}</TableCell>
                      <TableCell className="text-right tabular-nums text-red-700 dark:text-red-400">
                        {v.credit?.overdue ? rupeesExact(v.credit.overdue) : ""}
                      </TableCell>
                      <TableCell className="text-right">
                        {waiting ? (
                          <Link href={`${LEDGER_BASE_PATH}/inbox`}>
                            <Badge variant="outline" className="border-amber-300 font-normal text-amber-800 dark:text-amber-300">
                              {waiting} in Inbox
                            </Badge>
                          </Link>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  );
                })}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
