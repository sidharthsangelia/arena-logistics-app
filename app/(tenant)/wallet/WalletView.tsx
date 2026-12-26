"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, RefreshCw, ArrowUpRight, ArrowDownLeft, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

import { getWalletSummaryAction } from "@/actions/wallet/getWalletSummary.action";
import { getWalletTransactionsAction } from "@/actions/wallet/getWalletTransactions.action";
import { WALLET_HISTORY_RANGE_DAYS, type WalletHistoryRangeDays } from "@/lib/wallet/historyRange";
import { TopUpModal } from "@/components/wallet/TopUpModal";
import { RewardsPanel } from "@/components/rewards/RewardsPanel";
import { WalletPageTabs, type WalletPageTab } from "@/components/wallet/WalletPageParts";
import {
  QUICK_TOP_UPS,
  WALLET_LEDGER_GRID,
  WalletActivityCard,
  WalletBalanceCard,
  WalletBalanceCardV2,
  WalletBalanceSkeleton,
  WalletBalanceV2Skeleton,
  WalletHeaderV2,
  WalletLedgerCardV2,
  WalletLedgerV2Skeleton,
  WalletTransactionsSkeleton,
} from "@/components/wallet/WalletPageParts";
import Link from "next/link";
import { Money } from "@/components/ui/money";
import { StatusPill } from "@/components/ui/status-pill";
import type { Tone } from "@/lib/ui/tone";
import { cn } from "@/lib/utils";

const BALANCE_QUERY_KEY = ["wallet-balance"];
const TRANSACTIONS_QUERY_KEY = "wallet-transactions";

function fmt(amount: string | number, currency = "INR") {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency, maximumFractionDigits: 2 }).format(
    Number(amount),
  );
}

const TYPE_META: Record<string, { icon: React.ComponentType<{ className?: string }>; label: string; sign: string }> = {
  TOP_UP: { icon: ArrowDownLeft, label: "Top-up", sign: "+" },
  SHIPMENT_DEBIT: { icon: ArrowUpRight, label: "Shipment", sign: "−" },
  REFUND: { icon: RotateCcw, label: "Refund", sign: "+" },
  MANUAL_CREDIT: { icon: ArrowDownLeft, label: "Added by Arena", sign: "+" },
  MANUAL_DEBIT: { icon: ArrowUpRight, label: "Corrected by Arena", sign: "−" },
  ADJUSTMENT: { icon: RefreshCw, label: "Adjustment", sign: "±" },
};

const STATUS_VARIANT: Record<string, string> = {
  SUCCESS: "bg-green-50 text-green-700 border-green-200 dark:bg-green-950/40 dark:text-green-400 dark:border-green-900",
  PENDING: "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-400 dark:border-amber-900",
  FAILED: "bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-400 dark:border-red-900",
  REVERSED: "bg-muted text-muted-foreground border-border",
};

/**
 * The wallet page. With the rewards program on, a Wallet / Rewards switch sits
 * on top; page.tsx decides that on the server so the switch is there from the
 * first paint and loading.tsx can draw the same one.
 */
export function WalletView({
  rewardsEnabled,
  tiersOn = false,
  initialTab = "wallet",
}: {
  rewardsEnabled: boolean;
  tiersOn?: boolean;
  initialTab?: WalletPageTab;
}) {
  const [tab, setTab] = useState<WalletPageTab>(initialTab);

  if (!rewardsEnabled) return <WalletMoney />;

  return (
    <div className="mx-auto max-w-3xl v2:max-w-4xl py-8 space-y-6">
      <WalletHeaderV2 rewards />
      <WalletPageTabs value={tab} onValueChange={setTab} />
      {tab === "wallet" ? <WalletMoney embedded /> : <RewardsPanel tiersOn={tiersOn} />}
    </div>
  );
}

function WalletMoney({ embedded = false }: { embedded?: boolean }) {
  const qc = useQueryClient();
  const [modalOpen, setModalOpen] = useState(false);
  const [rangeDays, setRangeDays] = useState<WalletHistoryRangeDays>(7);
  // A quick add chip opens the modal on its amount. The modal reads its
  // suggestion once on mount, so the key remounts it per amount.
  const [preset, setPreset] = useState<number | undefined>(undefined);
  const openTopUp = (amount?: number) => {
    setPreset(amount);
    setModalOpen(true);
  };

  const balanceQuery = useQuery({
    queryKey: BALANCE_QUERY_KEY,
    queryFn: () => getWalletSummaryAction(),
    staleTime: 15_000,
  });

  const transactionsQuery = useQuery({
    queryKey: [TRANSACTIONS_QUERY_KEY, rangeDays],
    queryFn: () => getWalletTransactionsAction(rangeDays),
    staleTime: 15_000,
  });

  const refreshAll = () => {
    qc.invalidateQueries({ queryKey: BALANCE_QUERY_KEY });
    qc.invalidateQueries({ queryKey: [TRANSACTIONS_QUERY_KEY] });
  };

  function rangeTabsNode() {
    return (
      <Tabs
        value={String(rangeDays)}
        onValueChange={(v) => setRangeDays(Number(v) as WalletHistoryRangeDays)}
      >
        <TabsList>
          {WALLET_HISTORY_RANGE_DAYS.map((d) => (
            <TabsTrigger key={d} value={String(d)}>
              {d}d
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
    );
  }

  const summary = balanceQuery.data;
  const history = transactionsQuery.data;
  const currency = summary?.currency ?? history?.currency;
  const isRefreshing = balanceQuery.isFetching || transactionsQuery.isFetching;

  return (
    <div className={embedded ? "space-y-6" : "mx-auto max-w-3xl v2:max-w-4xl py-8 space-y-6"}>
      {!embedded && <WalletHeaderV2 rewards={false} />}

      <WalletBalanceCardV2
        amount={
          balanceQuery.isPending ? (
            <WalletBalanceV2Skeleton />
          ) : (
            <Money amount={summary?.balance ?? 0} currency={summary?.currency} paise className="text-display text-foreground" />
          )
        }
        actions={
          <>
            <Button variant="ghost" size="icon" className="size-10" onClick={refreshAll} disabled={isRefreshing} aria-label="Refresh balance">
              <RefreshCw className={isRefreshing ? "size-4 animate-spin" : "size-4"} />
            </Button>
            <Button className="h-10 px-4" onClick={() => openTopUp()}>
              <Plus className="size-4" />
              Add money
            </Button>
          </>
        }
        quick={QUICK_TOP_UPS.map((amt) => (
          <Button key={amt} variant="outline" size="sm" className="h-7 rounded-full px-3 tabular-nums" onClick={() => openTopUp(amt)}>
            + <Money amount={amt} />
          </Button>
        ))}
      />

      <WalletLedgerCardV2 rangeTabs={rangeTabsNode()}>
        {transactionsQuery.isPending && <WalletLedgerV2Skeleton />}
        {!transactionsQuery.isPending && history?.transactions.length === 0 && (
          <p className="flex h-28 items-center justify-center text-body text-muted-foreground">
            No activity in the last {rangeDays} days.
          </p>
        )}
        {!transactionsQuery.isPending &&
          history?.transactions.map((t) => <LedgerRowV2 key={t.id} t={t} currency={currency} />)}
      </WalletLedgerCardV2>

      <WalletBalanceCard
        amount={
          balanceQuery.isPending ? (
            <WalletBalanceSkeleton />
          ) : (
            <p className="text-3xl font-bold text-foreground">
              {fmt(summary?.balance ?? 0, summary?.currency)}
            </p>
          )
        }
        actions={
          <>
            <Button variant="outline" size="icon" onClick={refreshAll} disabled={isRefreshing}>
              <RefreshCw className={isRefreshing ? "h-4 w-4 animate-spin" : "h-4 w-4"} />
            </Button>
            <Button onClick={() => openTopUp()}>
              <Plus className="mr-2 h-4 w-4" />
              Recharge
            </Button>
          </>
        }
      />

      <WalletActivityCard rangeTabs={rangeTabsNode()}>
        {transactionsQuery.isPending && <WalletTransactionsSkeleton />}
        {!transactionsQuery.isPending && history?.transactions.length === 0 && (
          <p className="py-6 text-center text-sm text-muted-foreground">
            No transactions in the last {rangeDays} days.
          </p>
        )}
        {!transactionsQuery.isPending &&
          history?.transactions.map((t) => {
            const meta = TYPE_META[t.type] ?? TYPE_META.ADJUSTMENT;
            const Icon = meta.icon;
            return (
              <div key={t.id} className="flex items-center justify-between py-3 text-sm">
                <div className="flex items-center gap-3">
                  <div className="flex h-8 w-8 items-center justify-center rounded-full bg-muted">
                    <Icon className="h-4 w-4 text-muted-foreground" />
                  </div>
                  <div>
                    <p className="font-medium text-foreground">{meta.label}</p>
                    <p className="text-xs text-muted-foreground">
                      {new Date(t.createdAt).toLocaleString("en-IN")}
                      {t.shipmentId ? ` · Shipment ${t.shipmentId.slice(-8)}` : ""}
                    </p>
                  </div>
                </div>
                <div className="text-right">
                  <p className="font-semibold">
                    {meta.sign}
                    {fmt(t.amount, currency)}
                  </p>
                  <Badge variant="outline" className={`mt-0.5 text-[10px] ${STATUS_VARIANT[t.status] ?? ""}`}>
                    {t.status}
                  </Badge>
                </div>
              </div>
            );
          })}
      </WalletActivityCard>

      <TopUpModal
        key={preset ?? "custom"}
        suggestedAmount={preset}
        open={modalOpen}
        onOpenChange={setModalOpen}
        orgName={summary?.orgName}
        orgEmail={summary?.orgEmail ?? undefined}
        onSuccess={() => refreshAll()}
      />
    </div>
  );
}

// ─── New look ledger row ──────────────────────────────────────────────────────

type LedgerTxn = NonNullable<Awaited<ReturnType<typeof getWalletTransactionsAction>>>["transactions"][number];

const LEDGER_LABEL: Record<string, string> = {
  TOP_UP: "Money added",
  SHIPMENT_DEBIT: "Shipment payment",
  REFUND: "Refund",
  MANUAL_CREDIT: "Added by Arena",
  MANUAL_DEBIT: "Corrected by Arena",
  ADJUSTMENT: "Adjustment",
};

const LEDGER_STATUS: Record<string, { tone: Tone; label: string }> = {
  PENDING: { tone: "warning", label: "Pending" },
  FAILED: { tone: "danger", label: "Failed" },
  REVERSED: { tone: "neutral", label: "Reversed" },
};

const ledgerDate = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });
const ledgerTime = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true });

/**
 * Credits in green with a plus, debits in the text colour with a minus. A row
 * that did not settle is muted, so a failed top-up never reads as money in.
 */
function LedgerRowV2({ t, currency }: { t: LedgerTxn; currency?: string }) {
  const meta = TYPE_META[t.type] ?? TYPE_META.ADJUSTMENT;
  const credit = meta.sign === "+";
  const settled = t.status === "SUCCESS";
  const status = LEDGER_STATUS[t.status];
  const at = new Date(t.createdAt);

  return (
    <div className={cn(WALLET_LEDGER_GRID, "h-14")}>
      <div className="min-w-0">
        <p className="text-body tabular-nums text-foreground">{ledgerDate.format(at)}</p>
        <p className="text-meta tabular-nums text-muted-foreground">{ledgerTime.format(at)}</p>
      </div>
      <div className="min-w-0">
        <p className="truncate text-body text-foreground">{LEDGER_LABEL[t.type] ?? meta.label}</p>
        <div className="flex h-4 items-center gap-3 text-meta text-muted-foreground">
          {t.shipmentNumber && t.shipmentId && (
            <Link href={`/shipments/${t.shipmentId}`} className="font-mono hover:text-foreground hover:underline">
              {t.shipmentNumber}
            </Link>
          )}
          {status && <StatusPill tone={status.tone} label={status.label} className="[&>span]:h-4 [&>span]:text-meta" />}
        </div>
      </div>
      <p
        className={cn(
          "text-right text-body font-medium tabular-nums",
          t.status === "FAILED" || t.status === "REVERSED"
            ? "text-muted-foreground line-through decoration-muted-foreground/50"
            : !settled ? "text-muted-foreground" : credit ? "text-tone-success-foreground" : "text-foreground",
        )}
      >
        {meta.sign === "±" ? "" : credit ? "+" : "\u2212"}
        <Money amount={t.amount} currency={currency} paise />
      </p>
      <p className="text-right text-body tabular-nums text-muted-foreground">
        {t.balanceAfter && settled ? <Money amount={t.balanceAfter} currency={currency} paise /> : ""}
      </p>
    </div>
  );
}
