/**
 * The ledger overview's sections. Each is its own async server component with
 * a skeleton of the same size, so the page streams them in independently and
 * nothing moves when they land. Headings and labels are static and render at
 * once; only figures wait.
 */

import Link from "next/link";
import { AlertTriangle } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireLedgerAccess } from "@/lib/ledger/access.server";
import { LEDGER_BASE_PATH } from "@/lib/ledger/config";
import { getCustomerBalances } from "@/lib/ledger/customers.server";
import { monthLabel } from "@/lib/ledger/dates";
import { getOverviewData } from "@/lib/ledger/overview.server";
import { listVendorSummaries, vendorTotals } from "@/lib/ledger/vendors.server";
import { inboxCount } from "@/lib/ledger/vendorBills/queries.server";
import { getMoneyPositions } from "@/lib/ledger/bank/bank.server";

import { KpiCard } from "../KpiCard";
import { istDate, pct, rupees, signedRupees } from "../format";
import { MarginTrendChart } from "./MarginTrendChart";

// ── Are we making money? ──────────────────────────────────────────────────

const MARGIN_LABELS = [
  "Gross margin this month",
  "Margin %",
  "Same point last month",
  "Last month in full",
] as const;

export function MarginKpisSkeleton() {
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {MARGIN_LABELS.map((l) => (
          <KpiCard key={l} label={l} loading />
        ))}
      </div>
      <div className="flex h-5 items-center">
        <Skeleton className="h-3 w-72" />
      </div>
    </div>
  );
}

export async function MarginKpis() {
  await requireLedgerAccess();
  const d = await getOverviewData();
  const c = d.current;
  const diff = c.margin - d.previousToDate.margin;
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard
          label={MARGIN_LABELS[0]}
          value={rupees(c.margin)}
          tone={c.margin < 0 ? "bad" : "default"}
          note={`${rupees(c.margin - d.fees.current)} after ${rupees(d.fees.current)} gateway fees`}
        />
        <KpiCard
          label={MARGIN_LABELS[1]}
          value={pct(c.marginPct)}
          note={`Last month ${pct(d.previous.marginPct)}`}
        />
        <KpiCard
          label={MARGIN_LABELS[2]}
          value={rupees(d.previousToDate.margin)}
          tone={diff < 0 ? "bad" : diff > 0 ? "good" : "default"}
          note={`This month is ${signedRupees(diff)} against it, before fees`}
        />
        <KpiCard
          label={MARGIN_LABELS[3]}
          value={rupees(d.previous.margin)}
          note={`${monthLabel(d.lastMonth)}: ${rupees(d.previous.margin - d.fees.previous)} after fees`}
        />
      </div>
      <p className="flex h-5 items-center text-xs text-muted-foreground">
        {c.count} sales on {rupees(c.revenueWithCost)} revenue. {Math.round(c.estimatedSharePct)}% of it is on estimated vendor cost
        {c.revenueNoCost > 0 ? `, and ${rupees(c.revenueNoCost)} has no cost recorded and is left out` : ""}.
      </p>
    </div>
  );
}

// ── Money owed and held ───────────────────────────────────────────────────

const MONEY_LABELS = ["Owed to us", "Owed for over 30 days", "Customer wallets we hold", "Customers owing"] as const;

export function MoneyKpisSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {MONEY_LABELS.map((l) => (
        <KpiCard key={l} label={l} loading />
      ))}
    </div>
  );
}

export async function MoneyKpis() {
  await requireLedgerAccess();
  const { totals } = await getCustomerBalances();
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <KpiCard label={MONEY_LABELS[0]} value={rupees(totals.owed)} note="Pay at hub, unpaid invoices" />
      <KpiCard
        label={MONEY_LABELS[1]}
        value={rupees(totals.late)}
        tone={totals.late > 0 ? "bad" : "default"}
        note={`Over 90 days: ${rupees(totals.aging.d90)}`}
      />
      <KpiCard label={MONEY_LABELS[2]} value={rupees(totals.walletHeld)} note="Prepaid, not yet spent" />
      <KpiCard
        label={MONEY_LABELS[3]}
        value={String(totals.customersOwing)}
        note={<Link className="underline-offset-2 hover:underline" href={`${LEDGER_BASE_PATH}/customers`}>See customers</Link>}
      />
    </div>
  );
}

// ── Money with vendors ────────────────────────────────────────────────────

const VENDOR_LABELS_ROW = ["We owe vendors", "Due in the next 7 days", "In vendor wallets", "Waiting in the Inbox"] as const;

export function VendorKpisSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {VENDOR_LABELS_ROW.map((l) => (
        <KpiCard key={l} label={l} loading />
      ))}
    </div>
  );
}

export async function VendorKpis() {
  await requireLedgerAccess();
  const [vendors, inbox] = await Promise.all([listVendorSummaries(), inboxCount()]);
  const t = vendorTotals(vendors);
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <KpiCard label={VENDOR_LABELS_ROW[0]} value={rupees(t.owedToCredit)} note={`Overdue: ${rupees(t.overdue)}`} tone={t.overdue > 0 ? "bad" : "default"} />
      <KpiCard label={VENDOR_LABELS_ROW[1]} value={rupees(t.dueIn7Days)} note="Unpaid bills falling due" />
      <KpiCard
        label={VENDOR_LABELS_ROW[2]}
        value={rupees(t.walletsHeld)}
        tone={t.lowWallets.length ? "bad" : "default"}
        note={t.lowWallets.length ? `${t.lowWallets.map((w) => w.name).join(", ")} low` : "None running low"}
      />
      <KpiCard
        label={VENDOR_LABELS_ROW[3]}
        value={String(inbox)}
        tone={inbox > 0 ? "bad" : "good"}
        note={<Link className="underline-offset-2 hover:underline" href={`${LEDGER_BASE_PATH}/inbox`}>{inbox ? "Open the Inbox" : "Books are current"}</Link>}
      />
    </div>
  );
}

// ── Bank and cash ─────────────────────────────────────────────────────────

const BANK_LABELS = ["In the bank", "Cash in hand", "Razorpay on the way", "COD to pay customers"] as const;

export function BankKpisSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {BANK_LABELS.map((l) => (
        <KpiCard key={l} label={l} loading />
      ))}
    </div>
  );
}

export async function BankKpis() {
  await requireLedgerAccess();
  const m = await getMoneyPositions();
  const lastStmt = m.accounts.filter((a) => a.kind === "BANK" && a.lastStatement).map((a) => a.lastStatement!.day).sort()[0];
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <KpiCard
        label={BANK_LABELS[0]}
        value={m.accounts.some((a) => a.kind === "BANK") ? rupees(m.bankTotal) : "No account yet"}
        note={
          <Link className="underline-offset-2 hover:underline" href={`${LEDGER_BASE_PATH}/bank`}>
            {m.unmatchedLines ? `${m.unmatchedLines} lines to match` : lastStmt ? `Statements to ${istDate(lastStmt)}` : "Upload a statement"}
          </Link>
        }
      />
      <KpiCard label={BANK_LABELS[1]} value={rupees(m.cashInHand)} note="Cash collected, less cash paid in" />
      <KpiCard
        label={BANK_LABELS[2]}
        value={rupees(m.razorpay.onTheWay)}
        note={m.razorpay.configured ? `${m.razorpay.onTheWayCount} top-ups not settled yet` : "Razorpay keys not set"}
      />
      <KpiCard
        label={BANK_LABELS[3]}
        value={rupees(m.cod.owedToCustomers)}
        note={`Courier still holds ${rupees(m.cod.onTheWay)}`}
      />
    </div>
  );
}

// ── Trend ─────────────────────────────────────────────────────────────────

export function TrendCard({ children }: { children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Last 12 months</CardTitle>
        <CardDescription>Revenue and gross margin by month of booking, ex GST.</CardDescription>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

export function TrendSkeleton() {
  return (
    <div className="space-y-3">
      <div className="flex h-5 items-center gap-4">
        <Skeleton className="h-3 w-28" />
        <Skeleton className="h-3 w-24" />
      </div>
      <Skeleton className="h-64 w-full" />
    </div>
  );
}

export async function Trend() {
  await requireLedgerAccess();
  const d = await getOverviewData();
  return <MarginTrendChart data={d.trend} />;
}

// ── Loss-making sales ─────────────────────────────────────────────────────

export function LossCard({ children }: { children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <AlertTriangle className="h-4 w-4 text-muted-foreground" />
          Loss-making sales this month
        </CardTitle>
        <CardDescription>Revenue below vendor cost, worst first.</CardDescription>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

export function LossListSkeleton() {
  return (
    <div className="h-72 space-y-2">
      {Array.from({ length: 5 }).map((_, i) => (
        <div key={i} className="flex h-12 items-center justify-between gap-3 rounded-md border px-3">
          <div className="space-y-1.5">
            <Skeleton className="h-3.5 w-32" />
            <Skeleton className="h-3 w-44" />
          </div>
          <Skeleton className="h-4 w-16" />
        </div>
      ))}
    </div>
  );
}

export async function LossList() {
  await requireLedgerAccess();
  const { losses, current } = await getOverviewData();
  return (
    <div className="h-72 space-y-2 overflow-y-auto">
      {losses.length === 0 ? (
        <p className="flex h-full items-center justify-center text-sm text-muted-foreground">
          No sale has lost money this month.
        </p>
      ) : (
        <>
          {losses.map((r) => (
            <Link
              key={r.id}
              href={
                r.kind === "SHIPMENT"
                  ? `${LEDGER_BASE_PATH}/shipments?q=${encodeURIComponent(r.reference)}&state=LOSS`
                  : `/arena-dashboard/invoices/manual/${r.id}`
              }
              className="flex h-12 items-center justify-between gap-3 rounded-md border px-3 hover:bg-muted/50"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{r.reference}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {r.customerName} · {istDate(r.date)}
                </p>
              </div>
              <span className="shrink-0 text-sm font-medium tabular-nums text-red-700 dark:text-red-400">
                {rupees(r.margin)}
              </span>
            </Link>
          ))}
          {current.lossCount > losses.length ? (
            <Link
              href={`${LEDGER_BASE_PATH}/shipments?state=LOSS`}
              className="block py-1 text-center text-xs text-muted-foreground hover:underline"
            >
              See all {current.lossCount}
            </Link>
          ) : null}
        </>
      )}
    </div>
  );
}

// ── By business line ──────────────────────────────────────────────────────

export function LineCard({ children }: { children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">This month by business line</CardTitle>
        <CardDescription>A booking with door pickup counts on two lines.</CardDescription>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

const LINE_HEAD = ["Line", "Revenue", "Margin", "%"];

function LineHead() {
  return (
    <TableHeader>
      <TableRow>
        {LINE_HEAD.map((h, i) => (
          <TableHead key={h} className={i > 0 ? "text-right" : undefined}>
            {h}
          </TableHead>
        ))}
      </TableRow>
    </TableHeader>
  );
}

export function LineTableSkeleton() {
  return (
    <div className="h-72">
      <Table>
        <LineHead />
        <TableBody>
          {Array.from({ length: 4 }).map((_, i) => (
            <TableRow key={i} className="h-11">
              <TableCell><Skeleton className="h-3.5 w-32" /></TableCell>
              <TableCell><Skeleton className="ml-auto h-3.5 w-16" /></TableCell>
              <TableCell><Skeleton className="ml-auto h-3.5 w-16" /></TableCell>
              <TableCell><Skeleton className="ml-auto h-3.5 w-10" /></TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

export async function LineTable() {
  await requireLedgerAccess();
  const { byLine } = await getOverviewData();
  return (
    <div className="h-72 overflow-y-auto">
      <Table>
        <LineHead />
        <TableBody>
          {byLine.length === 0 ? (
            <TableRow>
              <TableCell colSpan={4} className="h-24 text-center text-sm text-muted-foreground">
                No sales this month yet.
              </TableCell>
            </TableRow>
          ) : (
            byLine.map((g) => (
              <TableRow key={g.key} className="h-11">
                <TableCell>
                  <span className="text-sm">{g.label}</span>
                  {g.estimatedSharePct > 0 ? (
                    <Badge variant="outline" className="ml-2 text-[10px]">
                      {Math.round(g.estimatedSharePct)}% est.
                    </Badge>
                  ) : null}
                </TableCell>
                <TableCell className="text-right tabular-nums">{rupees(g.revenue)}</TableCell>
                <TableCell className={g.margin < 0 ? "text-right tabular-nums text-red-700" : "text-right tabular-nums"}>
                  {rupees(g.margin)}
                </TableCell>
                <TableCell className="text-right tabular-nums">{pct(g.marginPct)}</TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </div>
  );
}
