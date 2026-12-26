"use client";

/**
 * The reward points chip in the tenant header, beside the wallet balance.
 *
 * Shows the spendable points. Opening it shows a small card: points ready,
 * points on the way, tier, the next milestone and any live boost, with links
 * to the Rewards tab and to booking.
 *
 * Stays fresh the same way the wallet chip does: a booking or top-up anywhere
 * in the app re-reads the balance, and so does coming back to the tab (at most
 * once a minute), which is how a delivery that unlocked points shows up.
 *
 * When the spendable balance has grown since this browser last saw it, the
 * chip says so once: a quiet spark from the chip and a toast. Spending never
 * celebrates; it just counts down.
 */

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { ArrowRight, Coins, Hourglass, Zap } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { getRewardsHeaderCardAction, refreshRewardsPointsAction } from "@/actions/rewards/rewardsHeader.action";
import type { RewardsCompact } from "@/lib/rewards/queries";
import { celebrate } from "@/lib/celebrate";
import { cn } from "@/lib/utils";
import { onWalletChanged } from "@/utils/wallet/events";

import { CountUp } from "./CountUp";

const SEEN_KEY = (orgId: string) => `arena.rewards.seenAvailable.${orgId}`;
const FOCUS_REFRESH_MS = 60_000;

const points = (n: number) => `${n.toLocaleString("en-IN")} pts`;
const inr = (n: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(n);

function shortDay(isoDay: string) {
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" }).format(
    new Date(`${isoDay}T12:00:00+05:30`),
  );
}

export function RewardsPointsChip({
  orgId,
  available: initialAvailable,
  pending: initialPending,
  canRedeem,
}: {
  orgId: string;
  available: number;
  pending: number;
  /** Points can be spent at checkout right now. */
  canRedeem: boolean;
}) {
  const [balance, setBalance] = useState({ available: initialAvailable, pending: initialPending });
  const [card, setCard] = useState<RewardsCompact | null>(null);
  const [cardFailed, setCardFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [glow, setGlow] = useState(false);
  const [, startTransition] = useTransition();
  const chipRef = useRef<HTMLButtonElement>(null);
  const lastRefresh = useRef(0);

  // Compare with what this browser last saw; celebrate growth, once.
  const noteBalance = useCallback(
    (available: number) => {
      let seen: number | null = null;
      try {
        const raw = window.localStorage.getItem(SEEN_KEY(orgId));
        seen = raw === null ? null : Number(raw);
        window.localStorage.setItem(SEEN_KEY(orgId), String(available));
      } catch {
        return; // storage blocked: no celebration rather than one on every visit
      }
      if (seen === null || !Number.isFinite(seen) || available <= seen) return;
      const gained = available - seen;
      // Deferred a frame: called from the mount effect too, and the chip should
      // be painted (and measurable for the confetti origin) before it glows.
      requestAnimationFrame(() => {
        setGlow(true);
        setTimeout(() => setGlow(false), 1600);
        celebrate("spark", chipRef.current);
      });
      toast.success(`${inr(gained)} in points ready to use`, {
        description: canRedeem ? "Turn on \"Use points\" at checkout to spend them." : undefined,
      });
    },
    [orgId, canRedeem],
  );

  useEffect(() => noteBalance(initialAvailable), [initialAvailable, noteBalance]);

  const refresh = useCallback(() => {
    lastRefresh.current = Date.now();
    startTransition(async () => {
      const result = await refreshRewardsPointsAction();
      if (!result.ok) return;
      setBalance({ available: result.available, pending: result.pending });
      noteBalance(result.available);
      setCard(null); // the fuller card is re-read next time it opens
    });
  }, [noteBalance]);

  useEffect(() => onWalletChanged(refresh), [refresh]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - lastRefresh.current > FOCUS_REFRESH_MS) refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refresh]);

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (next && !card) {
      setCardFailed(false);
      startTransition(async () => {
        const result = await getRewardsHeaderCardAction();
        if (result.ok) setCard(result.card);
        else setCardFailed(true);
      });
    }
  };

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <button
          ref={chipRef}
          type="button"
          aria-label={`Reward points: ${points(balance.available)}`}
          className={cn(
            "flex h-7 items-center gap-1.5 rounded-md border px-2 text-sm font-medium transition-[background-color,box-shadow,border-color] duration-500",
            "border-border bg-muted/40 text-foreground hover:bg-muted",
            glow && "border-amber-300 bg-amber-50 shadow-[0_0_0_3px_rgba(251,191,36,0.18)] dark:border-amber-800 dark:bg-amber-950/40",
          )}
        >
          <Coins className={cn("h-3.5 w-3.5 shrink-0 transition-colors", glow ? "text-amber-600 dark:text-amber-400" : "text-amber-600/80 dark:text-amber-400")} />
          <CountUp value={balance.available} format={points} />
        </button>
      </PopoverTrigger>

      <PopoverContent align="end" sideOffset={8} className="w-80 p-0">
        <div className="px-4 pt-4 pb-3">
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase v2:normal-case v2:tracking-normal">Reward points</p>
          <div className="mt-1 flex items-baseline gap-2">
            <CountUp value={balance.available} format={inr} className="text-2xl font-semibold text-foreground" />
            <span className="text-xs text-muted-foreground">ready to use</span>
          </div>
          <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
            <Hourglass className="h-3 w-3" />
            {balance.pending > 0 ? `${inr(balance.pending)} on the way, unlocking as parcels are delivered` : "Nothing waiting on a delivery"}
          </p>
        </div>

        <Separator />

        {/* The fuller card: fixed-height rows so nothing moves when it lands. */}
        <div className="space-y-3 px-4 py-3 text-sm">
          <div className="flex h-5 items-center justify-between gap-3">
            <span className="text-muted-foreground">Tier</span>
            {card ? (
              <span className="font-medium text-foreground">{card.tierName ?? "Standard"}</span>
            ) : cardFailed ? (
              <span className="text-xs text-muted-foreground">Unavailable</span>
            ) : (
              <Skeleton className="h-4 w-16" />
            )}
          </div>

          <div className="space-y-1.5">
            <div className="flex h-5 items-center justify-between gap-3">
              <span className="text-muted-foreground">Next milestone</span>
              {card ? (
                <span className="text-xs text-foreground">
                  {card.next ? `${inr(card.next.points)} at ${card.next.threshold} deliveries` : "All reached"}
                </span>
              ) : cardFailed ? (
                <span className="text-xs text-muted-foreground">Unavailable</span>
              ) : (
                <Skeleton className="h-4 w-28" />
              )}
            </div>
            <div className="h-1.5">
              {card?.next ? (
                <Progress value={Math.min(100, (card.next.delivered / card.next.threshold) * 100)} className="h-1.5" />
              ) : card ? null : (
                <Skeleton className="h-1.5 w-full" />
              )}
            </div>
          </div>

          {card?.campaign && (
            <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50/60 px-2.5 py-2 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
              <Zap className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
              <span>
                {card.campaign.bannerText ?? `${card.campaign.name}: ${card.campaign.multiplier}x points`} until{" "}
                {shortDay(card.campaign.lastDay)}
              </span>
            </div>
          )}
        </div>

        <Separator />

        <div className="flex items-center justify-between gap-2 px-3 py-2.5">
          <Button asChild variant="ghost" size="sm" className="h-8 text-xs" onClick={() => setOpen(false)}>
            <Link href="/wallet?tab=rewards">View rewards</Link>
          </Button>
          <Button asChild size="sm" className="h-8 text-xs" onClick={() => setOpen(false)}>
            <Link href="/book">
              {canRedeem ? "Book and use points" : "Book a shipment"}
              <ArrowRight className="ml-1 h-3.5 w-3.5" />
            </Link>
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
