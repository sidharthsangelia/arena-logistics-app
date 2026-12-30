"use client";

/**
 * One vendor: for a credit vendor, what we owe, which bills are unpaid and the
 * payments made; for a prepaid one, the wallet worked out from its opening
 * balance, the money put in, and the portal checks.
 */

import * as React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Undo2 } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { reverseVendorPaymentAction, reverseWalletTxnAction } from "@/actions/ledger/vendors.action";
import { LEDGER_BASE_PATH } from "@/lib/ledger/config";
import type { VendorDetail } from "@/lib/ledger/vendors.server";
import { BILL_TYPE_LABELS, PAYMENT_METHOD_LABELS, type PaymentMethod } from "@/lib/ledger/vendorBills/rules";

import { KpiCard } from "../KpiCard";
import { istDate, rupees, rupeesExact } from "../format";
import { ledgerFetch } from "../ledgerFetch";
import { useLedgerInvalidate } from "../bills/LineActions";
import { EditVendorDialog, PortalBalanceDialog, RecordPaymentDialog, WalletMoneyDialog } from "./VendorForms";

function Reverse({ onReverse }: { onReverse: (reason: string) => Promise<{ ok: boolean; message: string }> }) {
  const invalidate = useLedgerInvalidate();
  const [open, setOpen] = React.useState(false);
  const [why, setWhy] = React.useState("");
  const [pending, start] = React.useTransition();
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="ghost" className="h-7 px-2" aria-label="Reverse">
          <Undo2 className="h-3.5 w-3.5" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-64 space-y-2" align="end">
        <Input autoFocus placeholder="Why reverse it" value={why} onChange={(e) => setWhy(e.target.value)} />
        <Button
          size="sm"
          variant="destructive"
          className="w-full"
          disabled={pending || why.trim().length < 3}
          onClick={() =>
            start(async () => {
              const r = await onReverse(why);
              if (r.ok) {
                toast.success(r.message);
                invalidate();
                setOpen(false);
              } else toast.error(r.message);
            })
          }
        >
          Reverse
        </Button>
      </PopoverContent>
    </Popover>
  );
}

function SimpleTable({ head, rows, empty, loading }: { head: string[]; rows: React.ReactNode[][]; empty: string; loading: boolean }) {
  return (
    <div className="overflow-x-auto rounded-md border">
      <Table>
        <TableHeader>
          <TableRow>
            {head.map((h, i) => (
              <TableHead key={h || i} className={i > 0 && i < head.length - 1 ? "text-right" : undefined}>
                {h}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {loading ? (
            Array.from({ length: 4 }).map((_, i) => (
              <TableRow key={i} className="h-11">
                {head.map((h, j) => (
                  <TableCell key={h || j}><Skeleton className="h-3.5 w-16" /></TableCell>
                ))}
              </TableRow>
            ))
          ) : rows.length === 0 ? (
            <TableRow>
              <TableCell colSpan={head.length} className="h-20 text-center text-sm text-muted-foreground">
                {empty}
              </TableCell>
            </TableRow>
          ) : (
            rows.map((r, i) => (
              <TableRow key={i} className="h-11">
                {r.map((c, j) => (
                  <TableCell key={j} className={j > 0 && j < r.length - 1 ? "text-right tabular-nums" : undefined}>
                    {c}
                  </TableCell>
                ))}
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </div>
  );
}

const WALLET_TYPE: Record<string, string> = {
  OPENING: "Opening balance",
  RECHARGE: "Top-up",
  REFUND: "Put back by vendor",
  ADJUSTMENT: "Correction",
};

export function VendorDetailView({ id, prepaid }: { id: string; prepaid: boolean }) {
  const query = useQuery({
    queryKey: ["ledger-vendor", id],
    queryFn: ({ signal }) => ledgerFetch<VendorDetail>(`/api/ledger/vendors/${id}`, signal),
    staleTime: 15_000,
  });
  const d = query.data;
  const loading = !d;
  // The layout follows the vendor's mode; before data arrives, the server's
  // answer for the mode keeps the skeleton the same shape.
  const isPrepaid = d ? d.paymentMode === "PREPAID" : prepaid;
  const w = d?.wallet;
  const c = d?.credit;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        {d ? (
          <>
            <Badge variant="outline" className="font-normal">
              {isPrepaid ? "Prepaid wallet" : `Credit, ${d.paymentTermsDays} days`}
            </Badge>
            {d.vendor.gstin ? <span className="font-mono text-xs text-muted-foreground">GSTIN {d.vendor.gstin}</span> : null}
            <div className="ml-auto flex flex-wrap gap-2">
              <EditVendorDialog key={JSON.stringify(d.vendor)} d={d} />
              {isPrepaid ? (
                <>
                  <PortalBalanceDialog vendorId={d.id} />
                  <WalletMoneyDialog vendorId={d.id} hasOpening={Boolean(w?.since)} />
                </>
              ) : (
                <RecordPaymentDialog vendorId={d.id} tdsPercent={d.vendor.tdsPercent} owed={c?.owed ?? 0} />
              )}
            </div>
          </>
        ) : (
          <div className="flex h-9 w-full items-center gap-2">
            <Skeleton className="h-5 w-28" />
            <Skeleton className="ml-auto h-8 w-64" />
          </div>
        )}
      </div>
      {query.isError ? <p className="text-sm text-destructive">{(query.error as Error).message}</p> : null}

      {isPrepaid ? (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiCard
              label="Wallet balance"
              loading={loading}
              value={w?.since ? rupees(w.balance) : "Not set up"}
              tone={w?.lowBalance ? "bad" : "default"}
              note={w?.since ? `Since ${istDate(w.since)}` : "Set an opening balance to start"}
            />
            <KpiCard label="Money put in" loading={loading} value={rupees(w?.topUps)} note="Opening, top-ups, refunds, corrections" />
            <KpiCard label="Billed from the wallet" loading={loading} value={rupees(w?.billedFromWallet)} note="Posted bills paid from the wallet" />
            <KpiCard
              label="Bookings not billed yet"
              loading={loading}
              value={rupees(w?.estimatedUnbilled)}
              note={`${w?.unbilledCount ?? 0} legs on estimated cost with GST`}
            />
          </div>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Money in and corrections</CardTitle>
            </CardHeader>
            <CardContent>
              <SimpleTable
                loading={loading}
                head={["Date", "Amount", "What", ""]}
                empty="Nothing yet. Start with the opening balance."
                rows={(d?.walletTxns ?? []).map((t) => [
                  istDate(t.date),
                  <span key="a" className={t.reversed ? "line-through text-muted-foreground" : undefined}>{rupeesExact(t.amount)}</span>,
                  <span key="w">
                    {WALLET_TYPE[t.type] ?? t.type}
                    {t.reference ? <span className="block font-mono text-xs text-muted-foreground">{t.reference}</span> : null}
                    {t.note ? <span className="block text-xs text-muted-foreground">{t.note}</span> : null}
                  </span>,
                  t.reversed ? (
                    <span key="r" className="text-xs text-muted-foreground">Reversed</span>
                  ) : (
                    <Reverse key="r" onReverse={(why) => reverseWalletTxnAction(t.id, why)} />
                  ),
                ])}
              />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Portal checks</CardTitle>
            </CardHeader>
            <CardContent>
              <SimpleTable
                loading={loading}
                head={["Checked", "Portal", "Ledger", "Gap"]}
                empty="No check yet. Type the portal balance once a week."
                rows={(d?.checks ?? []).map((k) => [
                  istDate(k.checkedAt),
                  rupeesExact(k.portalBalance),
                  rupeesExact(k.appBalance),
                  <span key="g">
                    {rupeesExact(k.portalBalance - k.appBalance)}
                    {k.acknowledged ? <span className="block text-xs text-muted-foreground">Cleared: {k.note}</span> : null}
                  </span>,
                ])}
              />
            </CardContent>
          </Card>
        </>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiCard label="We owe" loading={loading} value={rupees(c?.owed)} note={`Billed ${rupees(c?.billed)}, credited ${rupees(c?.credited)}`} />
            <KpiCard label="Due in the next 7 days" loading={loading} value={rupees(c?.dueIn7Days)} note="Unpaid bills falling due" />
            <KpiCard label="Overdue" loading={loading} value={rupees(c?.overdue)} tone={(c?.overdue ?? 0) > 0 ? "bad" : "default"} note="Past their due date" />
            <KpiCard label="Paid" loading={loading} value={rupees(c?.paid)} note={`TDS withheld ${rupees(c?.tdsWithheld)}`} />
          </div>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Bills</CardTitle>
            </CardHeader>
            <CardContent>
              <SimpleTable
                loading={loading}
                head={["Bill", "Total", "Paid", "Outstanding", "Due"]}
                empty="No posted bills to pay."
                rows={(c?.bills ?? []).map((b) => [
                  <Link key="b" href={`${LEDGER_BASE_PATH}/bills/${b.id}`} className="hover:underline">
                    <span className="font-mono text-xs">{b.billNumber}</span>
                    <span className="block text-xs text-muted-foreground">
                      {BILL_TYPE_LABELS[b.type]} · {istDate(b.billDate)}
                    </span>
                  </Link>,
                  rupeesExact(b.total),
                  rupeesExact(b.paid),
                  <span key="o" className={b.overdue ? "text-red-700 dark:text-red-400" : undefined}>
                    {b.outstanding ? rupeesExact(b.outstanding) : "Paid"}
                  </span>,
                  b.dueDate ? istDate(b.dueDate) : "",
                ])}
              />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Payments</CardTitle>
            </CardHeader>
            <CardContent>
              <SimpleTable
                loading={loading}
                head={["Paid on", "Amount", "TDS", "How", ""]}
                empty="No payments recorded."
                rows={(d?.payments ?? []).map((p) => [
                  istDate(p.paidAt),
                  <span key="a" className={p.reversed ? "line-through text-muted-foreground" : undefined}>{rupeesExact(p.amount)}</span>,
                  p.tdsWithheld ? rupeesExact(p.tdsWithheld) : "",
                  <span key="m">
                    {PAYMENT_METHOD_LABELS[p.method as PaymentMethod] ?? p.method}
                    {p.reference ? <span className="block font-mono text-xs text-muted-foreground">{p.reference}</span> : null}
                  </span>,
                  p.reversed ? (
                    <span key="r" className="text-xs text-muted-foreground">Reversed</span>
                  ) : (
                    <Reverse key="r" onReverse={(why) => reverseVendorPaymentAction(p.id, why)} />
                  ),
                ])}
              />
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
