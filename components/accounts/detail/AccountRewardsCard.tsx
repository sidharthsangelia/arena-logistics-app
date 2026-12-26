// components/accounts/detail/AccountRewardsCard.tsx
//
// An org's reward points, read only, for Arena admins supporting a customer
// ("why are my points pending?"). Points are a liability on Arena's books, so
// this is money material and the page shows it to admins only. Admins can
// adjust points and pin a tier from here (rewardsSystem.md 17); the monthly
// score breakdown is shown here and never to the customer (D4).
//
// The shell (chrome and headings) is shared with the skeleton so the page does
// not move when the numbers land.

import { Gift } from "lucide-react";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { prisma } from "@/utils/db";
import { getRewardsSummary } from "@/lib/rewards/queries";
import { getRewardsConfig } from "@/lib/rewards/liveConfig";
import { activePinFor, earnTierFor } from "@/lib/rewards/tiers";
import { rewardsTiersSwitchOn } from "@/lib/rewards/switch";
import { SCORE_FACTOR_LABELS } from "@/lib/rewards/configSchema";
import type { ScoreFactor } from "@/lib/rewards/score";
import type { RewardsLedgerRow } from "@/lib/rewards/types";

import { AccountRewardsActions } from "./AccountRewardsActions";

const LABELS: Record<string, string> = {
  AVAILABLE: "Available",
  PENDING: "Pending",
  EARNED: "Earned, lifetime",
  EXPIRED: "Expired, lifetime",
};

const WELCOME: Record<string, string> = {
  GRANTED: "Paid",
  NEEDS_KYC: "Held: no PAN or Aadhaar on file",
  PROCESSING: "Due, being granted",
  NOT_YET: "Not reached",
};

function rupees(n: number) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(n);
}

function rowLabel(row: RewardsLedgerRow) {
  const type = row.type.replace(/_/g, " ").toLowerCase();
  const status =
    row.type === "REDEEM" && row.status === "VOIDED"
      ? " (returned)"
      : row.status !== "AVAILABLE" && !(row.type === "REDEEM" && row.status === "CONSUMED")
        ? ` (${row.status.toLowerCase()})`
        : "";
  const coupon = row.couponBonus ? `, ${row.couponBonus} from coupon` : "";
  const campaign = row.campaignBonus ? `, ${row.campaignBonus} from campaign` : "";
  return `${type.charAt(0).toUpperCase()}${type.slice(1)}${status}${coupon}${campaign}${row.byName ? `, by ${row.byName}` : ""}`;
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Gift className="h-4 w-4 text-muted-foreground" />
          Rewards
        </CardTitle>
        <CardDescription>Points, tier and score. 1 point is ₹1.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">{children}</CardContent>
    </Card>
  );
}

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <div className="mt-1 flex h-5 items-center text-sm font-semibold">{value}</div>
    </div>
  );
}

export async function AccountRewardsCard({
  orgId,
  skipPayment,
  isBusinessAssociate,
}: {
  orgId: string;
  skipPayment: boolean;
  isBusinessAssociate: boolean;
}) {
  const now = new Date();
  const tiersOn = rewardsTiersSwitchOn();
  const [s, config, pin, snapshot] = await Promise.all([
    getRewardsSummary({ id: orgId, skipPayment, isBusinessAssociate }),
    getRewardsConfig(),
    activePinFor(orgId, now),
    prisma.loyaltyScoreSnapshot.findFirst({
      where: { orgId },
      orderBy: { periodMonth: "desc" },
      select: { periodMonth: true, score: true, factors: true, tier: true, action: true },
    }),
  ]);
  const tier = await earnTierFor(orgId, config, now);
  const tierName = (key: string) => config.tiers.find((t) => t.key === key)?.name ?? key;
  const factors = ((snapshot?.factors as { factors?: ScoreFactor[]; penalty?: number } | null) ?? null);

  return (
    <Shell>
      <div className="grid grid-cols-2 gap-4">
        <Stat label={LABELS.AVAILABLE} value={rupees(s.available)} />
        <Stat label={LABELS.PENDING} value={rupees(s.pending)} />
        <Stat label={LABELS.EARNED} value={rupees(s.lifetimeEarned)} />
        <Stat label={LABELS.EXPIRED} value={rupees(s.lifetimeExpired)} />
      </div>
      <div className="space-y-1 text-xs text-muted-foreground">
        <p>Welcome bonus: {WELCOME[s.welcome.state]}</p>
        <p>
          {s.milestones.delivered} delivered
          {s.milestones.next ? `, next milestone at ${s.milestones.next.threshold}` : ", all milestones reached"}
        </p>
        <p>Earns {Number(s.earnPct.toFixed(2))}% of freight{s.payAtHub ? " (pay at hub rate)" : ""}</p>
        <p>
          {tiersOn ? `Tier: ${tier.name}` : "Tiers are off: everyone earns the rate without tiers"}
          {pin ? `, pinned to ${tierName(pin.tier)} until ${new Date(pin.expiresAt.getTime() - 1).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })} (${pin.reason})` : ""}
        </p>
        <p>
          {snapshot
            ? `Score ${snapshot.score} of 1000 for ${snapshot.periodMonth}, ${snapshot.action.toLowerCase()}`
            : "Not scored yet. The first monthly run scores it."}
        </p>
      </div>
      {factors?.factors && (
        <div className="space-y-1 rounded-md border p-2 text-xs">
          {factors.factors.map((f) => (
            <div key={f.key} className="flex justify-between gap-2">
              <span className="text-muted-foreground">
                {SCORE_FACTOR_LABELS[f.key] ?? f.key} ({Math.round(f.value * 100)}% of {f.weight})
              </span>
              <span className="tabular-nums">{Math.round(f.contribution)}</span>
            </div>
          ))}
          {factors.penalty ? (
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">Bookings put on hold</span>
              <span className="tabular-nums">−{factors.penalty}</span>
            </div>
          ) : null}
        </div>
      )}
      <AccountRewardsActions
        orgId={orgId}
        tiers={config.tiers.map((t) => ({ key: t.key, name: t.name }))}
        tiersOn={tiersOn}
        pinned={Boolean(pin)}
      />
      <div className="divide-y border-t">
        {s.recent.length === 0 && <p className="pt-3 text-xs text-muted-foreground">No ledger entries yet.</p>}
        {s.recent.slice(0, 6).map((row) => (
          <div key={row.id} className="flex items-center justify-between gap-2 py-2 text-xs">
            <div className="min-w-0">
              <p className="truncate font-medium">{rowLabel(row)}</p>
              <p className="truncate text-muted-foreground">
                {new Date(row.createdAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}
                {row.shipmentNumber ? ` · ${row.shipmentNumber}` : ""}
              </p>
            </div>
            <span className="shrink-0 font-semibold">
              {row.type === "EXPIRE" || row.type === "REDEEM" || row.type === "ADJUSTMENT_DEBIT" ? "−" : "+"}
              {rupees(row.points)}
            </span>
          </div>
        ))}
      </div>
    </Shell>
  );
}

export function AccountRewardsCardSkeleton() {
  return (
    <Shell>
      <div className="grid grid-cols-2 gap-4">
        {Object.values(LABELS).map((label) => (
          <Stat key={label} label={label} value={<Skeleton className="h-4 w-16" />} />
        ))}
      </div>
      <div className="space-y-1">
        {[40, 32, 28, 44, 36].map((w) => (
          <div key={w} className="flex h-4 items-center">
            <Skeleton className="h-3" style={{ width: `${w * 4}px` }} />
          </div>
        ))}
      </div>
      <div className="flex gap-2">
        <Skeleton className="h-8 w-28" />
        <Skeleton className="h-8 w-24" />
      </div>
      <div className="divide-y border-t">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="flex items-center justify-between py-2">
            <div>
              <div className="flex h-4 items-center">
                <Skeleton className="h-3 w-24" />
              </div>
              <div className="flex h-4 items-center">
                <Skeleton className="h-3 w-32" />
              </div>
            </div>
            <Skeleton className="h-3 w-10" />
          </div>
        ))}
      </div>
    </Shell>
  );
}
