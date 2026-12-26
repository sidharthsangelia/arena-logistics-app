import { BarChart3, Building2, HandCoins, ReceiptText } from "lucide-react";

import { Skeleton } from "@/components/ui/skeleton";
import { WalletOverviewSkeleton } from "@/components/wallet/admin/WalletPanelSkeletons";
import {
  WALLET_TAB,
  WALLET_TAB_ACTIVE,
  WALLET_TABS_BAR,
  WALLET_TAB_KEYS,
  WALLET_TAB_META,
  type WalletTabKey,
} from "@/lib/wallet/adminConfig";
import { cn } from "@/lib/utils";

const TAB_ICONS: Record<WalletTabKey, React.ElementType> = {
  overview: BarChart3,
  organisations: Building2,
  transactions: ReceiptText,
  collections: HandCoins,
};

/**
 * Covers the instant between clicking Wallets in the sidebar and the route
 * rendering.
 *
 * Everything on this screen that does not come from the database is printed
 * here as itself: the heading, the sentence under it, the four tab names. Those
 * are the same words the page renders a moment later, in the same boxes, so the
 * swap is invisible — nothing that was readable becomes a grey bar and nothing
 * moves. Only the period select, which needs the URL, and the panel, which needs
 * the money, are placeholders.
 *
 * The panel fallback is the overview's, because the overview is the tab a
 * sidebar click lands on. Arriving on any other tab means arriving with ?tab= in
 * the URL, and the page's own boundary picks the matching shape from there.
 */
export default function ArenaWalletsLoading() {
  return (
    <div className="mx-auto max-w-screen-2xl space-y-6 px-6 py-8 v2:max-w-none v2:lg:px-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight v2:text-title v2:font-semibold v2:tracking-[-0.015em]">Wallets and money</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Every rupee across the platform: what you are holding for customers, what
            moved, and what is still owed to you.
          </p>
        </div>

        <Skeleton className="h-9 w-40 rounded-md" />
      </div>

      {/* Same markup as WalletTabsNav, minus the click handling it cannot have
          yet. Labels and keys come from the same config the nav reads, so the
          bar cannot drift out of step with it, and the buttons occupy exactly
          the space the real ones will. */}
      <div
        role="tablist"
        aria-label="Wallet views"
        className={WALLET_TABS_BAR}
      >
        {WALLET_TAB_KEYS.map((key) => {
          const Icon = TAB_ICONS[key];
          const isActive = key === "overview";

          return (
            <span
              key={key}
              role="tab"
              aria-selected={isActive}
              className={cn(
                WALLET_TAB,
                isActive
                  ? WALLET_TAB_ACTIVE
                  : "text-muted-foreground",
              )}
            >
              <Icon className="h-4 w-4 shrink-0 v2:hidden" />
              {WALLET_TAB_META[key].label}
            </span>
          );
        })}
      </div>

      <WalletOverviewSkeleton />
    </div>
  );
}
