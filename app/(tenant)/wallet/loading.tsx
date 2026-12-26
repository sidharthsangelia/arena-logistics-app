import { Plus, RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  QUICK_TOP_UPS,
  WalletActivityCard,
  WalletBalanceCard,
  WalletBalanceCardV2,
  WalletBalanceSkeleton,
  WalletBalanceV2Skeleton,
  WalletHeaderV2,
  WalletLedgerCardV2,
  WalletLedgerV2Skeleton,
  WalletPageTabs,
  WalletTransactionsSkeleton,
} from "@/components/wallet/WalletPageParts";
import { Money } from "@/components/ui/money";
import { WALLET_HISTORY_RANGE_DAYS } from "@/lib/wallet/historyRange";
import { rewardsEnabled } from "@/lib/rewards/flags";

/**
 * Covers the wallet page's chunk arriving. Built from the page's own card shells
 * (WalletPageParts), so the icon, headings, buttons and range tabs are the real
 * ones; only the balance and the transaction rows, which come from the
 * database, are skeletons.
 *
 * Buttons and tabs are inert (no pointer events, out of the tab order) rather
 * than disabled, so they keep their real colour and do not change when the
 * page takes over. The range starts on 7 days, as the page does.
 */
export default function WalletLoading() {
  const rewards = rewardsEnabled();
  const rangeTabs = (
    <Tabs value="7" className="pointer-events-none" aria-hidden>
      <TabsList>
        {WALLET_HISTORY_RANGE_DAYS.map((d) => (
          <TabsTrigger key={d} value={String(d)} tabIndex={-1}>
            {d}d
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
  return (
    <div className="mx-auto max-w-3xl v2:max-w-4xl py-8 space-y-6" aria-busy="true">
      <WalletHeaderV2 rewards={rewards} />
      {/* The page opens on the Wallet tab, so that is the one drawn here. */}
      {rewards && <WalletPageTabs value="wallet" />}
      <WalletBalanceCardV2
        amount={<WalletBalanceV2Skeleton />}
        actions={
          <>
            <Button variant="ghost" size="icon" tabIndex={-1} aria-hidden className="pointer-events-none size-10">
              <RefreshCw className="size-4" />
            </Button>
            <Button tabIndex={-1} aria-hidden className="pointer-events-none h-10 px-4">
              <Plus className="size-4" />
              Add money
            </Button>
          </>
        }
        quick={QUICK_TOP_UPS.map((amt) => (
          <Button key={amt} variant="outline" size="sm" tabIndex={-1} aria-hidden className="pointer-events-none h-7 rounded-full px-3 tabular-nums">
            + <Money amount={amt} />
          </Button>
        ))}
      />
      <WalletLedgerCardV2 rangeTabs={rangeTabs}>
        <WalletLedgerV2Skeleton />
      </WalletLedgerCardV2>
      <WalletBalanceCard
        amount={<WalletBalanceSkeleton />}
        actions={
          <>
            <Button variant="outline" size="icon" tabIndex={-1} aria-hidden className="pointer-events-none">
              <RefreshCw className="h-4 w-4" />
            </Button>
            <Button tabIndex={-1} aria-hidden className="pointer-events-none">
              <Plus className="mr-2 h-4 w-4" />
              Recharge
            </Button>
          </>
        }
      />

      <WalletActivityCard rangeTabs={rangeTabs}>
        <WalletTransactionsSkeleton />
      </WalletActivityCard>
    </div>
  );
}
