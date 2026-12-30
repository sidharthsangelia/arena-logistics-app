"use client";

/**
 * components/rewards/RewardsPanel.tsx
 *
 * The Rewards tab on the wallet page (rewardsSystem.md 18.1): balance, tier
 * and how to move up, what is pending and why, the next milestone, offers,
 * the points history, a live campaign, and a short burst of confetti for a
 * tier up or bonus (18.4).
 *
 * Loading: every card's chrome and heading render at once; only the numbers
 * and rows are skeletons, each inside a box of the real line's height, so
 * nothing moves when the data lands. The notice line under the balance always
 * shows exactly one message, so it never appears or disappears.
 */

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Gift, Info, Trophy, Hourglass, History, Ticket, Medal, BadgePercent, TriangleAlert, Zap } from "lucide-react";

import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import { getRewardsSummaryAction } from "@/actions/rewards/getRewardsSummary.action";
import type { RewardsLedgerRow, RewardsSummary } from "@/lib/rewards/types";
import { couponConditionsLine, couponEffectLabel, type CouponOffer } from "@/lib/rewards/coupons";

import { Celebrate } from "./Celebrate";
import { CountUp } from "./CountUp";
import { RewardsExplainerDialog } from "./RewardsExplainerDialog";

export const REWARDS_SUMMARY_QUERY_KEY = ["rewards-summary"];

function rupees(points: number) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(points);
}

function shortDate(iso: string) {
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(
    new Date(iso),
  );
}

function pct(n: number) {
  return `${Number(n.toFixed(2))}%`;
}

export function RewardsPanel({ tiersOn = false }: { tiersOn?: boolean }) {
  const query = useQuery({
    queryKey: REWARDS_SUMMARY_QUERY_KEY,
    queryFn: () => getRewardsSummaryAction(),
    staleTime: 30_000,
  });

  if (query.data && !query.data.enabled) {
    return (
      <Card>
        <CardContent className="py-10 text-center text-sm text-muted-foreground">
          Rewards are not available on this account.
        </CardContent>
      </Card>
    );
  }

  if (query.isError) {
    return (
      <Card>
        <CardContent className="py-10 text-center text-sm text-muted-foreground">
          We could not load your rewards. Please refresh the page.
        </CardContent>
      </Card>
    );
  }

  const summary = query.data?.enabled ? query.data.summary : null;

  return (
    <div className="space-y-6">
      <Celebrate moment={summary?.celebrate ?? null} />
      <BalanceCard summary={summary} />

      {/* The server says whether tiers are on before the data loads, so the
          card's space is reserved and nothing moves when it lands. */}
      {tiersOn && <TierCard summary={summary} />}

      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <MilestoneCard summary={summary} />
        <PendingCard summary={summary} />
      </div>

      <HistoryCard summary={summary} />

      {/* Last, so appearing once the data lands moves nothing above it. Not
          shown at all while coupons are switched off. */}
      {summary?.offers && <OffersCard offers={summary.offers} />}
    </div>
  );
}

// ---------------------------------------------------------------------------

function BalanceCard({ summary }: { summary: RewardsSummary | null }) {
  return (
    <Card>
      <CardContent className="space-y-4 py-6">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-amber-50 dark:bg-amber-950/40">
              <Gift className="h-6 w-6 text-amber-600 dark:text-amber-400" />
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Reward points</p>
              {summary ? (
                <p className="text-3xl font-bold text-foreground">
                  <CountUp value={summary.available} from={0} format={rupees} />
                </p>
              ) : (
                <div className="flex h-9 items-center">
                  <Skeleton className="h-7 w-32" />
                </div>
              )}
              <div className="flex h-5 items-center text-sm text-muted-foreground">
                {summary ? (
                  <span>
                    {rupees(summary.pending)} pending · you earn {pct(summary.earnPct)} of freight back
                  </span>
                ) : (
                  <Skeleton className="h-3.5 w-56" />
                )}
              </div>
            </div>
          </div>
          <RewardsExplainerDialog
            earnPct={summary?.earnPct ?? null}
            expiryMonths={summary?.expiryMonths ?? null}
            canRedeem={summary?.canRedeem ?? false}
            hasCoupons={summary?.offers != null}
            rules={summary?.rules ?? null}
            tier={summary?.tier ?? null}
          />
        </div>

        <div className="flex min-h-10 items-center gap-2 rounded-md bg-muted/60 px-3 py-2 text-sm">
          <Info className="h-4 w-4 shrink-0 text-muted-foreground" />
          {summary ? <Notice summary={summary} /> : <Skeleton className="h-3.5 w-72" />}
        </div>
      </CardContent>
    </Card>
  );
}

/** The single most useful thing to tell this org right now. */
function Notice({ summary }: { summary: RewardsSummary }) {
  if (summary.welcome.state === "NEEDS_KYC") {
    return (
      <span>
        Your {rupees(summary.welcome.points)} welcome bonus is waiting.{" "}
        <Link href="/settings" className="font-medium text-primary underline-offset-4 hover:underline">
          Add your PAN or Aadhaar number
        </Link>{" "}
        to claim it.
      </span>
    );
  }
  if (summary.tier?.downgradeWarning) {
    return <span>{summary.tier.downgradeWarning}</span>;
  }
  if (summary.expiringSoon) {
    return (
      <span>
        {rupees(summary.expiringSoon.points)} of your points expire on {shortDate(summary.expiringSoon.firstDate)}.
        {summary.canRedeem ? " Use them on your next shipment." : ""}
      </span>
    );
  }
  if (summary.campaign) {
    return (
      <span className="flex items-center gap-1.5">
        <Zap className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
        {summary.campaign.bannerText ?? `${summary.campaign.name}: ${Number(summary.campaign.multiplier.toFixed(2))}x points on bookings`}
        {` until ${shortDate(`${summary.campaign.lastDay}T12:00:00+05:30`)}.`}
      </span>
    );
  }
  if (summary.welcome.state === "NOT_YET") {
    return <span>Your first delivered shipment also earns a {rupees(summary.welcome.points)} welcome bonus.</span>;
  }
  return (
    <span>
      1 point is ₹1. Points unlock when a shipment is delivered and stay usable for {summary.expiryMonths} months.
    </span>
  );
}

// ---------------------------------------------------------------------------

/**
 * Tier, its benefits in plain words, progress to the next one without
 * numbers, up to three hints (section 5.4). Rows keep fixed heights so the
 * skeleton and the real card are the same size.
 */
function TierCard({ summary }: { summary: RewardsSummary | null }) {
  const t = summary?.tier ?? null;
  const loading = !summary;

  return (
    <Card>
      <CardHeader className="flex flex-row items-center gap-2 pb-2">
        <Medal className="h-4 w-4 text-muted-foreground" />
        <p className="text-sm font-semibold">Your tier</p>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex h-7 items-center gap-2">
          {loading ? (
            <Skeleton className="h-5 w-40" />
          ) : t ? (
            <>
              <span className="text-xl font-semibold text-foreground">{t.name}</span>
              {t.pinned && <Badge variant="outline">Held for you</Badge>}
            </>
          ) : (
            <span className="text-sm text-muted-foreground">Tiers are not available on this account.</span>
          )}
        </div>
        <div className="flex h-5 items-center text-sm text-muted-foreground">
          {loading ? (
            <Skeleton className="h-3.5 w-72" />
          ) : t ? (
            <span>
              You earn {pct(t.earnPct)} of freight back, and new points last {t.expiryMonths} months.
              {t.next ? ` ${t.next.name} earns ${pct(t.next.earnPct)}.` : ""}
            </span>
          ) : null}
        </div>
        {loading || (t && t.progress !== null) ? (
          t && t.progress !== null ? <Progress value={Math.round(t.progress * 100)} /> : <Skeleton className="h-1 w-full rounded-full" />
        ) : (
          <div className="h-1" />
        )}
        <div className="flex h-4 items-center text-xs text-muted-foreground">
          {loading ? (
            <Skeleton className="h-3 w-48" />
          ) : t ? (
            <span>
              {t.next
                ? t.progressPhrase ?? "Your tier is worked out on the 1st of each month."
                : "You are in our top tier. Thank you for shipping with us."}
            </span>
          ) : null}
        </div>
        <ul className="min-h-12 space-y-1 text-xs text-muted-foreground">
          {loading ? (
            <>
              <li className="flex h-4 items-center"><Skeleton className="h-3 w-56" /></li>
              <li className="flex h-4 items-center"><Skeleton className="h-3 w-44" /></li>
            </>
          ) : t?.downgradeWarning ? (
            <li className="flex items-center gap-1.5 text-amber-700 dark:text-amber-400">
              <TriangleAlert className="h-3.5 w-3.5 shrink-0" />
              {t.downgradeWarning}
            </li>
          ) : null}
          {!loading && t?.hints.map((h) => <li key={h}>• {h}</li>)}
        </ul>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------

function MilestoneCard({ summary }: { summary: RewardsSummary | null }) {
  const m = summary?.milestones;
  const progress =
    m && m.next ? Math.round(((m.delivered - m.previousThreshold) / (m.next.threshold - m.previousThreshold)) * 100) : 100;

  return (
    <Card>
      <CardHeader className="flex flex-row items-center gap-2 pb-2">
        <Trophy className="h-4 w-4 text-muted-foreground" />
        <p className="text-sm font-semibold">Next milestone</p>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex h-5 items-center text-sm">
          {m ? (
            m.next ? (
              <span>
                {m.next.threshold} delivered shipments: <span className="font-semibold">{rupees(m.next.points)} bonus</span>
              </span>
            ) : (
              <span>Every milestone reached. Thank you for shipping with us.</span>
            )
          ) : (
            <Skeleton className="h-3.5 w-48" />
          )}
        </div>
        {m ? <Progress value={progress} /> : <Skeleton className="h-1 w-full rounded-full" />}
        <div className="flex h-4 items-center text-xs text-muted-foreground">
          {m ? (
            <span>
              {m.delivered} delivered{m.next ? `, ${m.next.threshold - m.delivered} to go` : ""}
            </span>
          ) : (
            <Skeleton className="h-3 w-28" />
          )}
        </div>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------

function PendingCard({ summary }: { summary: RewardsSummary | null }) {
  const items = summary?.pendingItems.slice(0, 4);

  return (
    <Card>
      <CardHeader className="flex flex-row items-center gap-2 pb-2">
        <Hourglass className="h-4 w-4 text-muted-foreground" />
        <p className="text-sm font-semibold">Pending points</p>
      </CardHeader>
      <CardContent className="divide-y">
        {!items &&
          Array.from({ length: 2 }).map((_, i) => (
            <div key={i} className="flex items-center justify-between py-2">
              <div>
                <div className="flex h-5 items-center">
                  <Skeleton className="h-3.5 w-28" />
                </div>
                <div className="flex h-4 items-center">
                  <Skeleton className="h-3 w-44" />
                </div>
              </div>
              <Skeleton className="h-3.5 w-12" />
            </div>
          ))}
        {items && items.length === 0 && (
          <p className="py-2 text-sm text-muted-foreground">Nothing pending. Points from new bookings show here.</p>
        )}
        {items?.map((item) => (
          <div key={item.id} className="flex items-center justify-between gap-3 py-2">
            <div className="min-w-0">
              <Link
                href={`/shipments/${item.shipmentId}`}
                className="block truncate text-sm font-medium text-foreground underline-offset-4 hover:underline"
              >
                {item.shipmentNumber}
              </Link>
              <p className="text-xs text-muted-foreground">{item.reason}</p>
            </div>
            <span className="shrink-0 text-sm font-semibold">+{rupees(item.points)}</span>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------

function ledgerLabel(row: RewardsLedgerRow): { label: string; sign: "+" | "−"; muted: boolean; badge?: string } {
  switch (row.type) {
    case "EARN": {
      if (row.status === "VOIDED") return { label: "Booking cancelled or unpaid", sign: "+", muted: true, badge: "Void" };
      const extras = [
        row.couponBonus ? `${rupees(row.couponBonus)} from a coupon` : null,
        row.campaignBonus ? `${rupees(row.campaignBonus)} from an offer` : null,
      ].filter(Boolean);
      const label = extras.length ? `Earned on booking, ${extras.join(" and ")}` : "Earned on booking";
      if (row.status === "PENDING") return { label, sign: "+", muted: false, badge: "Pending" };
      return { label, sign: "+", muted: false };
    }
    case "WELCOME_BONUS":
      return { label: "Welcome bonus", sign: "+", muted: false };
    case "MILESTONE_BONUS":
      return { label: row.notes ? `Milestone: ${row.notes}` : "Milestone bonus", sign: "+", muted: false };
    case "ANNIVERSARY_BONUS":
      return { label: "Anniversary bonus", sign: "+", muted: false };
    case "TOPUP_BONUS":
      if (row.status === "VOIDED") return { label: "Top-up bonus", sign: "+", muted: true, badge: "Void" };
      if (row.status === "PENDING") return { label: "Top-up bonus, unlocks once you book the amount topped up", sign: "+", muted: false, badge: "Pending" };
      return { label: "Top-up bonus", sign: "+", muted: false };
    case "ADJUSTMENT_CREDIT":
      return { label: row.notes ? `Added by Arena: ${row.notes}` : "Added by Arena", sign: "+", muted: false };
    case "EXPIRE":
      return { label: "Points expired", sign: "−", muted: false };
    case "REDEEM":
      if (row.status === "VOIDED") return { label: "Used on booking", sign: "−", muted: true, badge: "Returned" };
      return { label: row.byName ? `Used on booking by ${row.byName}` : "Used on booking", sign: "−", muted: false };
    case "ADJUSTMENT_DEBIT":
      return { label: row.notes ? `Removed by Arena: ${row.notes}` : "Removed by Arena", sign: "−", muted: false };
    default:
      return { label: row.notes ?? "Points", sign: "+", muted: false };
  }
}

function HistoryCard({ summary }: { summary: RewardsSummary | null }) {
  const rows = summary?.recent;

  return (
    <Card>
      <CardHeader className="flex flex-row items-center gap-2 pb-2">
        <History className="h-4 w-4 text-muted-foreground" />
        <p className="text-sm font-semibold">Points history</p>
      </CardHeader>
      <CardContent className="divide-y">
        {!rows &&
          Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="flex items-center justify-between py-3">
              <div>
                <div className="flex h-5 items-center">
                  <Skeleton className="h-3.5 w-32" />
                </div>
                <div className="flex h-4 items-center">
                  <Skeleton className="h-3 w-40" />
                </div>
              </div>
              <Skeleton className="h-3.5 w-14" />
            </div>
          ))}
        {rows && rows.length === 0 && (
          <p className="py-6 text-center text-sm text-muted-foreground">
            No points yet. Book a shipment and its points appear here.
          </p>
        )}
        {rows?.map((row) => {
          const meta = ledgerLabel(row);
          return (
            <div key={row.id} className="flex items-center justify-between gap-3 py-3 text-sm">
              <div className="min-w-0">
                <p className={meta.muted ? "font-medium text-muted-foreground line-through" : "font-medium text-foreground"}>
                  {meta.label}
                  {meta.badge && (
                    <Badge variant="outline" className="ml-2 align-middle text-[10px] v2:text-xs">
                      {meta.badge}
                    </Badge>
                  )}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {shortDate(row.createdAt)}
                  {row.shipmentNumber && row.shipmentId ? (
                    <>
                      {" · "}
                      <Link href={`/shipments/${row.shipmentId}`} className="underline-offset-4 hover:underline">
                        {row.shipmentNumber}
                      </Link>
                    </>
                  ) : null}
                  {row.status === "AVAILABLE" && row.expiresAt ? ` · usable until ${shortDate(row.expiresAt)}` : ""}
                </p>
              </div>
              <span className={meta.muted ? "shrink-0 text-muted-foreground" : "shrink-0 font-semibold"}>
                {meta.sign}
                {rupees(row.points)}
              </span>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------

function OffersCard({ offers }: { offers: CouponOffer[] }) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center gap-2 pb-2">
        <Ticket className="h-4 w-4 text-muted-foreground" />
        <p className="text-sm font-semibold">Your offers</p>
      </CardHeader>
      <CardContent>
        {offers.length === 0 ? (
          <p className="py-2 text-sm text-muted-foreground">
            No offers right now. Offers made for your account show here and on the booking review step.
          </p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {offers.map((offer) => (
              <OfferTicket key={offer.id} offer={offer} />
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** One offer as a small ticket: the saving on the stub, the details beside it. */
function OfferTicket({ offer }: { offer: CouponOffer }) {
  const conditions = couponConditionsLine(offer);
  return (
    <div className="relative flex overflow-hidden rounded-lg border transition-shadow hover:shadow-sm">
      <div className="flex w-24 shrink-0 items-center justify-center bg-emerald-50/70 px-2 text-center dark:bg-emerald-950/30">
        <span className="text-xs leading-tight font-semibold text-emerald-700 dark:text-emerald-400">{couponEffectLabel(offer)}</span>
      </div>
      <div className="relative w-px border-l border-dashed">
        <span className="absolute -top-1.5 -left-1.5 h-3 w-3 rounded-full border bg-card" />
        <span className="absolute -bottom-1.5 -left-1.5 h-3 w-3 rounded-full border bg-card" />
      </div>
      <div className="min-w-0 flex-1 px-3 py-2.5">
        <p className="truncate text-sm font-medium text-foreground">{offer.title}</p>
        <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
          <BadgePercent className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
          {offer.kind === "AUTO" ? "Applied for you at checkout" : "One tap at checkout"}
        </p>
        {conditions && <p className="mt-0.5 text-[11px] v2:text-xs leading-snug text-muted-foreground">{conditions}</p>}
      </div>
    </div>
  );
}
