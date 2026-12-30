"use client";

/**
 * The Bank tab (docs/adminLedger.md section 8): balances from statements,
 * cash in hand, Razorpay money on the way and its fees, COD on the way and
 * owed to customers, the accounts, and the rules the ledger has learned.
 */

import * as React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Pencil, Plus, RefreshCw } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { setRuleActiveAction, syncRazorpayNowAction } from "@/actions/ledger/bank.action";
import type { MoneyPositions } from "@/lib/ledger/bank/bank.server";
import { LINE_KIND_LABELS, type LineKind } from "@/lib/ledger/bank/match";
import { LEDGER_BASE_PATH } from "@/lib/ledger/config";

import { KpiCard } from "../KpiCard";
import { istDate, rupees, rupeesExact } from "../format";
import { ledgerFetch } from "../ledgerFetch";
import { AccountDialog, UploadStatementDialog, useBankInvalidate } from "./BankForms";

export interface BankRule {
  id: string;
  contains: string;
  direction: string;
  kind: LineKind;
  partyId: string | null;
  note: string | null;
  active: boolean;
  hits: number;
  bankAccountId: string | null;
}

export function useBank(enabled = true) {
  return useQuery({
    queryKey: ["ledger-bank"],
    queryFn: ({ signal }) => ledgerFetch<{ positions: MoneyPositions; rules: BankRule[] }>("/api/ledger/bank", signal),
    staleTime: 15_000,
    enabled,
  });
}

function Rows({ cols, n }: { cols: number; n: number }) {
  return (
    <>
      {Array.from({ length: n }).map((_, i) => (
        <TableRow key={i} className="h-12">
          {Array.from({ length: cols }).map((__, j) => (
            <TableCell key={j}><Skeleton className="h-3.5 w-20" /></TableCell>
          ))}
        </TableRow>
      ))}
    </>
  );
}

export function BankOverview({ skeleton = false }: { skeleton?: boolean }) {
  const query = useBank(!skeleton);
  const invalidate = useBankInvalidate();
  const [pending, start] = React.useTransition();
  const m = query.data?.positions;
  const rules = query.data?.rules;
  const loading = !m;

  const sync = (all: boolean) =>
    start(async () => {
      const r = await syncRazorpayNowAction(all);
      if (r.ok) toast.success(r.message);
      else toast.error(r.message);
    });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        {m ? (
          <>
            <UploadStatementDialog accounts={m.accounts} />
            <AccountDialog
              trigger={
                <Button variant="outline">
                  <Plus className="mr-2 h-4 w-4" />
                  Add account
                </Button>
              }
            />
          </>
        ) : (
          <>
            <Skeleton className="h-9 w-44" />
            <Skeleton className="h-9 w-36" />
          </>
        )}
      </div>
      {query.isError ? <p className="text-sm text-destructive">{(query.error as Error).message}</p> : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard label="In the bank" loading={loading} value={rupees(m?.bankTotal)} note={`${m?.unmatchedLines ?? 0} lines to match`} />
        <KpiCard label="Cash in hand" loading={loading} value={rupees(m?.cashInHand)} note="Cash collected, less cash paid in" />
        <KpiCard
          label="Razorpay on the way"
          loading={loading}
          value={rupees(m?.razorpay.onTheWay)}
          note={`${m?.razorpay.onTheWayCount ?? 0} top-ups not settled yet`}
        />
        <KpiCard
          label="Settled, not in the bank yet"
          loading={loading}
          value={rupees(m?.razorpay.settledNotBanked)}
          note="Razorpay paid out; no statement line matched"
        />
        <KpiCard label="Gateway fees this month" loading={loading} value={rupees(m?.razorpay.feesThisMonth)} note="Without GST, taken off margin" />
        <KpiCard label="COD the courier holds" loading={loading} value={rupees(m?.cod.onTheWay)} note={`Delivered ${rupees(m?.cod.deliveredTotal)}, remitted ${rupees(m?.cod.remitted)}`} />
        <KpiCard label="COD to pay customers" loading={loading} value={rupees(m?.cod.owedToCustomers)} note={`Paid out so far ${rupees(m?.cod.paidOut)}`} />
        <KpiCard
          label="Razorpay last pulled"
          loading={loading}
          value={m?.razorpay.lastSyncedDay ? istDate(m.razorpay.lastSyncedDay) : m?.razorpay.configured ? "Never" : "Not set up"}
          note={m?.razorpay.configured ? "Pulls itself every morning" : "Needs RAZORPAY_KEY_ID and SECRET"}
        />
      </div>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2 space-y-0">
          <div>
            <CardTitle className="text-base">Accounts</CardTitle>
            <CardDescription>Balance from the opening balance and every statement line since.</CardDescription>
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={pending || !m?.razorpay.configured} onClick={() => sync(false)}>
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
              Pull Razorpay (7 days)
            </Button>
            <Button size="sm" variant="ghost" disabled={pending || !m?.razorpay.configured} onClick={() => sync(true)}>
              Since 1 April
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Account</TableHead>
                  <TableHead className="text-right">Balance</TableHead>
                  <TableHead>Last statement</TableHead>
                  <TableHead className="text-right">To match</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {!m ? (
                  <Rows cols={5} n={2} />
                ) : m.accounts.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="h-20 text-center text-sm text-muted-foreground">
                      No accounts yet. Add your bank account and a cash account.
                    </TableCell>
                  </TableRow>
                ) : (
                  m.accounts.map((a) => {
                    const gap = a.lastStatement ? a.lastStatement.statement - a.lastStatement.ledger : 0;
                    return (
                      <TableRow key={a.id} className="h-12">
                        <TableCell>
                          {a.kind === "BANK" ? (
                            <Link href={`${LEDGER_BASE_PATH}/bank/${a.id}`} className="text-sm font-medium hover:underline">
                              {a.name}
                            </Link>
                          ) : (
                            <span className="text-sm font-medium">{a.name}</span>
                          )}
                          <span className="block text-xs text-muted-foreground">
                            {a.kind === "CASH" ? "Cash in hand" : [a.bankName, a.last4 ? `ending ${a.last4}` : null].filter(Boolean).join(", ")}
                          </span>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{rupeesExact(a.balance)}</TableCell>
                        <TableCell className="text-sm">
                          {a.lastStatement ? (
                            <>
                              {istDate(a.lastStatement.day)}
                              {Math.abs(gap) > 1 ? (
                                <span className="block text-xs text-red-700 dark:text-red-400">
                                  Statement {rupeesExact(a.lastStatement.statement)}, ledger {rupeesExact(a.lastStatement.ledger)}
                                </span>
                              ) : (
                                <span className="block text-xs text-muted-foreground">Agrees with the statement</span>
                              )}
                            </>
                          ) : a.kind === "BANK" ? (
                            <span className="text-xs text-muted-foreground">None yet</span>
                          ) : null}
                        </TableCell>
                        <TableCell className="text-right">
                          {a.unmatched ? (
                            <Link href={`${LEDGER_BASE_PATH}/bank/${a.id}?status=UNMATCHED`}>
                              <Badge variant="outline" className="border-amber-300 font-normal text-amber-800 dark:text-amber-300">
                                {a.unmatched}
                              </Badge>
                            </Link>
                          ) : null}
                        </TableCell>
                        <TableCell className="text-right">
                          <AccountDialog
                            account={a}
                            trigger={
                              <Button size="sm" variant="ghost" className="h-7 px-2" aria-label="Edit account">
                                <Pencil className="h-3.5 w-3.5" />
                              </Button>
                            }
                          />
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">COD by customer</CardTitle>
            <CardDescription>Collected on delivered bookings, less what we paid them.</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="max-h-80 overflow-y-auto rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Customer</TableHead>
                    <TableHead className="text-right">Collected</TableHead>
                    <TableHead className="text-right">Paid out</TableHead>
                    <TableHead className="text-right">To pay</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {!m ? (
                    <Rows cols={4} n={3} />
                  ) : m.cod.byCustomer.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={4} className="h-20 text-center text-sm text-muted-foreground">
                        No COD delivered yet.
                      </TableCell>
                    </TableRow>
                  ) : (
                    m.cod.byCustomer.map((c) => (
                      <TableRow key={c.orgId} className="h-11">
                        <TableCell className="text-sm">{c.name}</TableCell>
                        <TableCell className="text-right tabular-nums">{rupeesExact(c.collected)}</TableCell>
                        <TableCell className="text-right tabular-nums">{c.paidOut ? rupeesExact(c.paidOut) : ""}</TableCell>
                        <TableCell className="text-right font-medium tabular-nums">{rupeesExact(c.owed)}</TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">What the ledger has learned</CardTitle>
            <CardDescription>Made when you tick Remember while matching a line. Off stops it; nothing it matched changes.</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="max-h-80 overflow-y-auto rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Narration contains</TableHead>
                    <TableHead>Means</TableHead>
                    <TableHead className="text-right">Used</TableHead>
                    <TableHead className="text-right">On</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {!rules ? (
                    <Rows cols={4} n={3} />
                  ) : rules.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={4} className="h-20 text-center text-sm text-muted-foreground">
                        Nothing yet.
                      </TableCell>
                    </TableRow>
                  ) : (
                    rules.map((r) => (
                      <TableRow key={r.id} className="h-11">
                        <TableCell className="font-mono text-xs">
                          {r.contains}
                          <span className="block font-sans text-muted-foreground">{r.direction === "IN" ? "money in" : "money out"}</span>
                        </TableCell>
                        <TableCell className="text-sm">{LINE_KIND_LABELS[r.kind]}</TableCell>
                        <TableCell className="text-right tabular-nums">{r.hits}</TableCell>
                        <TableCell className="text-right">
                          <Switch
                            checked={r.active}
                            aria-label="Rule on"
                            onCheckedChange={(v) =>
                              start(async () => {
                                const res = await setRuleActiveAction(r.id, v);
                                if (res.ok) invalidate();
                                else toast.error(res.message);
                              })
                            }
                          />
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
