/**
 * components/wallet/WalletPageParts.tsx
 *
 * The wallet page's two cards as shells, shared by the page (client, react-query)
 * and its route loading state (server). The shell is everything that never
 * changes: the icon, "Wallet balance", "Recent activity", the card chrome. The
 * page and the loading state pass in only what differs, so the loading state
 * cannot drift from the page and nothing moves when the page mounts.
 *
 * No "use client" and no hooks, so a loading.tsx can render it directly.
 */

import { Gift, Wallet } from "lucide-react";

import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader } from "@/components/layout/PageHeader";
import { cn } from "@/lib/utils";

export type WalletPageTab = "wallet" | "rewards";

/**
 * The Wallet / Rewards switch, shown only while the rewards program is on.
 * Without onValueChange it renders inert, for loading.tsx: same size, same
 * colours, so nothing moves when the page takes over.
 */
export function WalletPageTabs({
  value,
  onValueChange,
}: {
  value: WalletPageTab;
  onValueChange?: (tab: WalletPageTab) => void;
}) {
  const inert = !onValueChange;
  return (
    <Tabs
      value={value}
      // No handler at all when inert: loading.tsx is a server component, and a
      // function prop to the client Tabs would fail its server render.
      onValueChange={onValueChange ? (v) => onValueChange(v as WalletPageTab) : undefined}
      className={inert ? "pointer-events-none" : undefined}
      aria-hidden={inert || undefined}
    >
      <TabsList>
        <TabsTrigger value="wallet" tabIndex={inert ? -1 : undefined}>
          <Wallet className="h-4 w-4" />
          Wallet
        </TabsTrigger>
        <TabsTrigger value="rewards" tabIndex={inert ? -1 : undefined}>
          <Gift className="h-4 w-4" />
          Rewards
        </TabsTrigger>
      </TabsList>
    </Tabs>
  );
}

export function WalletBalanceCard({
  amount,
  actions,
}: {
  amount: React.ReactNode;
  actions: React.ReactNode;
}) {
  return (
    <Card className="v2:hidden">
      <CardContent className="flex items-center justify-between py-6">
        <div className="flex items-center gap-4">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
            <Wallet className="h-6 w-6 text-primary" />
          </div>
          <div>
            <p className="text-sm text-muted-foreground">Wallet balance</p>
            {amount}
          </div>
        </div>
        <div className="flex gap-2">{actions}</div>
      </CardContent>
    </Card>
  );
}

export function WalletActivityCard({
  rangeTabs,
  children,
}: {
  rangeTabs: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Card className="v2:hidden">
      <CardHeader className="flex flex-row items-center justify-between gap-4 pb-2">
        <p className="text-sm font-semibold">Recent activity</p>
        {rangeTabs}
      </CardHeader>
      <CardContent className="divide-y">{children}</CardContent>
    </Card>
  );
}

/** Stands in for the text-3xl balance: same 36px line, so no shift. */
export function WalletBalanceSkeleton() {
  return (
    <div className="flex h-9 items-center">
      <Skeleton className="h-7 w-40" />
    </div>
  );
}

/**
 * Transaction rows before they arrive. Each line is a skeleton inside a box of
 * the real line's height (20px label, 16px date, 20px amount, 20px badge), so
 * the row is exactly as tall as a real one.
 */
export function WalletTransactionsSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center justify-between py-3 text-sm">
          <div className="flex items-center gap-3">
            <div className="h-8 w-8 rounded-full bg-muted" />
            <div>
              <div className="flex h-5 items-center">
                <Skeleton className="h-3.5 w-24" />
              </div>
              <div className="flex h-4 items-center">
                <Skeleton className="h-3 w-36" />
              </div>
            </div>
          </div>
          <div className="flex flex-col items-end">
            <div className="flex h-5 items-center">
              <Skeleton className="h-3.5 w-20" />
            </div>
            <Skeleton className="mt-0.5 h-5 w-16 rounded-4xl" />
          </div>
        </div>
      ))}
    </>
  );
}

// ─── New look (docs/uiUxReview.md 7.7) ────────────────────────────────────────
// Rendered beside the current cards and switched by CSS, so the loading state
// and the page draw the same frame under either look.

/** Amounts on the quick add chips. The modal still lets the customer edit. */
export const QUICK_TOP_UPS = [1000, 2500, 5000] as const;

export function WalletHeaderV2({ rewards }: { rewards: boolean }) {
  return (
    <PageHeader
      className="hidden v2:flex"
      title="Wallet"
      description={
        rewards
          ? "Your prepaid balance and reward points. Bookings are paid from the balance."
          : "Your prepaid balance. Bookings are paid from here."
      }
    />
  );
}

/**
 * Balance in the display size with Add money right beside it, and quick
 * amounts under it. `actions` holds the buttons, `quick` the chips; the
 * loading state passes inert copies of both.
 */
export function WalletBalanceCardV2({
  amount,
  actions,
  quick,
}: {
  amount: React.ReactNode;
  actions: React.ReactNode;
  quick: React.ReactNode;
}) {
  return (
    <section
      aria-label="Wallet balance"
      className="hidden rounded-xl bg-card p-6 shadow-raised ring-1 ring-border v2:block"
    >
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
        <div className="min-w-0">
          <p className="text-meta text-muted-foreground">Available balance</p>
          <div className="mt-1 h-9.5">{amount}</div>
        </div>
        <div className="flex items-center gap-2">{actions}</div>
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-border pt-4">
        <span className="mr-1 text-meta text-muted-foreground">Quick add</span>
        {quick}
      </div>
    </section>
  );
}

/** Date, description, amount, balance after. Shared by the head, rows and skeleton. */
export const WALLET_LEDGER_GRID =
  "grid grid-cols-[8.5rem_minmax(0,1fr)_8rem_8rem] items-center gap-4 px-5";

export function WalletLedgerCardV2({
  rangeTabs,
  children,
}: {
  rangeTabs: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section
      aria-label="Wallet activity"
      className="hidden overflow-hidden rounded-xl bg-card shadow-raised ring-1 ring-border v2:block"
    >
      <header className="flex h-14 items-center justify-between gap-4 px-5">
        <h2 className="text-heading text-foreground">Activity</h2>
        {rangeTabs}
      </header>
      <div
        role="row"
        className={cn(WALLET_LEDGER_GRID, "h-9 border-y border-border bg-muted/40 text-meta text-muted-foreground")}
      >
        <span role="columnheader">Date</span>
        <span role="columnheader">Description</span>
        <span role="columnheader" className="text-right">Amount</span>
        <span role="columnheader" className="text-right">Balance</span>
      </div>
      <div className="divide-y divide-border">{children}</div>
    </section>
  );
}

/** The display line is 38px; the box keeps it so nothing moves. */
export function WalletBalanceV2Skeleton() {
  return (
    <div className="flex h-9.5 items-center">
      <Skeleton className="h-8 w-48" />
    </div>
  );
}

/** Rows as tall as real ones (h-14). */
export function WalletLedgerV2Skeleton({ rows = 4 }: { rows?: number }) {
  return (
    <>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={cn(WALLET_LEDGER_GRID, "h-14")}>
          <Skeleton className="h-4 w-24" />
          <div className="space-y-1">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-3.5 w-36" />
          </div>
          <Skeleton className="ml-auto h-4 w-20" />
          <Skeleton className="ml-auto h-4 w-20" />
        </div>
      ))}
    </>
  );
}
