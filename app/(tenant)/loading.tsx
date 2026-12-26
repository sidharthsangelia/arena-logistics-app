import { StatCardSubSkeleton, StatCardValueSkeleton } from "@/components/StatCard";
import { rewardsEnabled } from "@/lib/rewards/flags";
import {
  ON_THE_WAY_LIMIT,
  RECENT_SHIPMENTS_LIMIT,
  RECENT_WALLET_TXNS_LIMIT,
} from "@/lib/dashboard/tenantOverview";
import { partOfDayIst } from "@/lib/ui/relativeTime";

import {
  CardDescriptionSkeleton,
  DashboardLayout,
  GreetingNameSkeleton,
  RecentShipmentsBodySkeleton,
  RewardsSubSkeleton,
  RewardsValueSkeleton,
  WalletActivityBodySkeleton,
} from "./_dashboard/parts";
import {
  BalanceSkeleton,
  DashboardLayoutV2,
  GlanceValueSkeleton,
  MetaSkeleton,
  NeedsYouSkeleton,
  OnTheWaySkeleton,
} from "./_dashboard/v2";

/**
 * Covers the instant between clicking Dashboard and the route rendering. It is
 * the page's own layout (_dashboard/parts.tsx) with every slot filled by the
 * skeleton the page itself falls back to, so the greeting, date, buttons, card
 * titles, icons, fixed sub lines and the shipments table header are real here
 * too, and only the org's own numbers and rows wait.
 *
 * Two things are left out because only the org can say whether they appear:
 * the alerts and checklist (absent for most orgs) and the Business Associate
 * quotes card. Both sit where their arrival moves nothing above them.
 */
/*
 * Both looks are drawn and CSS shows the one in force (the `v2:` variant keys
 * off the shell's theme-v2 class), so this file never has to ask the flag.
 * The Business Associate quotes card is left out of the new look's skeleton
 * for the same reason as above: it sits last in its column.
 */
export default function DashboardLoading() {
  return (
    <>
      <div className="v2:hidden">
        <CurrentDashboardLoading />
      </div>
      <div className="hidden v2:block">
        <DashboardLayoutV2
          greeting={`Good ${partOfDayIst()}`}
          greetingName={<GreetingNameSkeleton />}
          checklist={null}
          needsYou={{ meta: <MetaSkeleton w="w-12" />, body: <NeedsYouSkeleton /> }}
          onTheWay={{ body: <OnTheWaySkeleton rows={ON_THE_WAY_LIMIT} /> }}
          glance={{
            balance: <BalanceSkeleton />,
            onTheWay: <GlanceValueSkeleton />,
            delivered: <GlanceValueSkeleton />,
            total: <MetaSkeleton w="w-28" />,
            rewards: rewardsEnabled()
              ? { value: <GlanceValueSkeleton w="w-20" />, sub: <MetaSkeleton w="w-44" /> }
              : undefined,
          }}
          walletActivity={{
            description: <MetaSkeleton w="w-24" />,
            body: <WalletActivityBodySkeleton rows={RECENT_WALLET_TXNS_LIMIT} />,
          }}
        />
      </div>
    </>
  );
}

function CurrentDashboardLoading() {
  return (
    <DashboardLayout
      greetingName={<GreetingNameSkeleton />}
      alerts={null}
      checklist={null}
      wallet={{
        value: <StatCardValueSkeleton className="w-24" />,
        sub: <StatCardSubSkeleton className="w-24" />,
      }}
      stats={{
        active: <StatCardValueSkeleton />,
        attention: <StatCardValueSkeleton />,
        delivered: <StatCardValueSkeleton />,
        deliveredSub: <StatCardSubSkeleton />,
      }}
      recentShipments={{
        description: <CardDescriptionSkeleton w="w-56" />,
        body: <RecentShipmentsBodySkeleton rows={RECENT_SHIPMENTS_LIMIT} />,
      }}
      walletActivity={{
        description: <CardDescriptionSkeleton w="w-28" />,
        body: <WalletActivityBodySkeleton rows={RECENT_WALLET_TXNS_LIMIT} />,
      }}
      rewards={rewardsEnabled() ? { value: <RewardsValueSkeleton />, sub: <RewardsSubSkeleton /> } : undefined}
    />
  );
}

