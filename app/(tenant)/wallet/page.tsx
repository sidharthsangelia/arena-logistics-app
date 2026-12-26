import { rewardsEnabled, rewardsTiersSwitchOn } from "@/lib/rewards/flags";

import { WalletView } from "./WalletView";

/**
 * Server shell so the Rewards switch is decided before the first paint. Reads
 * only an env switch, so it adds no wait. An org excluded from rewards (Arena's
 * own, test orgs) still sees the switch; the panel tells it rewards are off for
 * this account.
 *
 * ?tab=rewards opens the Rewards tab: rewards notices and emails link there.
 */
export default async function WalletPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const on = rewardsEnabled();
  const initialTab = on && (await searchParams).tab === "rewards" ? "rewards" : "wallet";
  // tiersOn lets the Rewards tab reserve the tier card's space before its data lands.
  return <WalletView rewardsEnabled={on} tiersOn={rewardsTiersSwitchOn()} initialTab={initialTab} />;
}
