"use client";

/**
 * "Use reward points" on the review step (rewardsSystem.md section 18.2).
 *
 * A preview only. The limits come from the same pure module the booking
 * transaction runs (lib/rewards/redeem.ts), but the server works them out again
 * from the balance at the moment of booking and refuses the booking rather than
 * spend a different number from the one shown here.
 *
 * Off by default: points are never spent without the customer turning this on.
 * Turning it on applies the most this booking allows, which is what nearly
 * everyone wants; the stepper is there for the few who want to keep some back.
 * Typed amounts are committed on blur or Enter, not every keystroke, because
 * each change re-checks the wallet balance for the new total.
 *
 * Turning points on gets a quiet spark from the row; turning them off does not.
 */

import { useRef, useState } from "react";
import { Check, Gift, Info, Minus, Plus } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import type { RedeemLimits } from "@/lib/rewards/redeem";
import { redeemLimitMessage } from "@/lib/rewards/redeem";
import { celebrate } from "@/lib/celebrate";
import { CountUp } from "@/components/rewards/CountUp";

const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;

/** Stepper increment: ₹10 on most bookings, ₹1 when the whole range is small. */
function stepFor(max: number) {
  return max <= 50 ? 1 : 10;
}

export function PointsRedeemPanel({
  availablePoints,
  limits,
  value,
  onChange,
}: {
  availablePoints: number;
  limits: RedeemLimits;
  value: number;
  onChange: (points: number) => void;
}) {
  const on = value > 0;
  const max = limits.maxRedeemable;
  const blocked = limits.blocked !== null;
  const [draft, setDraft] = useState<string | null>(null);
  const message = redeemLimitMessage(limits);
  const rowRef = useRef<HTMLLabelElement>(null);

  const clamp = (n: number) => Math.min(max, Math.max(1, Math.floor(n)));

  const commitDraft = () => {
    if (draft === null) return;
    const n = Number(draft);
    setDraft(null);
    onChange(Number.isFinite(n) && n >= 1 ? clamp(n) : 0);
  };

  const step = stepFor(max);

  // ── Nothing usable on this booking ──────────────────────────────────────
  if (blocked) {
    return (
      <div className="rounded-lg border border-dashed px-4 py-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
            <Gift className="h-4 w-4" />
            Reward points
          </div>
          <span className="text-sm tabular-nums text-muted-foreground">{inr(availablePoints)} available</span>
        </div>
        {limits.blocked === "NO_BALANCE" && (
          <Progress value={Math.min(100, (availablePoints / limits.minPoints) * 100)} className="mt-3 h-1.5" />
        )}
        {message && <p className="mt-2 text-xs text-muted-foreground">{message}</p>}
      </div>
    );
  }

  // ── Usable ──────────────────────────────────────────────────────────────
  return (
    <div
      className={cn(
        "rounded-lg border transition-colors",
        on ? "border-emerald-200 bg-emerald-50/50 dark:border-emerald-900 dark:bg-emerald-950/30" : "bg-background hover:border-foreground/20",
      )}
    >
      {/* The whole row toggles, not just the switch. */}
      <label ref={rowRef} htmlFor="use-points" className="flex cursor-pointer items-center gap-3 px-4 py-3">
        <div
          className={cn(
            "flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors duration-300",
            on ? "bg-emerald-600 text-white" : "bg-amber-50 text-amber-600 dark:bg-amber-950/40 dark:text-amber-400",
          )}
        >
          {on ? <Check className="h-4 w-4" /> : <Gift className="h-4 w-4" />}
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-foreground">
            {on ? `Using ${inr(value)} of your points` : `Use up to ${inr(max)} of your points`}
          </p>
          <p className="text-xs text-muted-foreground">
            {on ? (
              <span className="font-medium text-emerald-700 dark:text-emerald-400">
                You save <CountUp value={value} from={0} />
              </span>
            ) : (
              <>You have {inr(availablePoints)} in points. 1 point is ₹1 off.</>
            )}
          </p>
        </div>
        <Switch
          id="use-points"
          checked={on}
          onCheckedChange={(checked) => {
            setDraft(null);
            onChange(checked ? max : 0);
            if (checked) celebrate("spark", rowRef.current);
            toast(checked ? `Using ${inr(max)} in points on this booking` : "Points kept for later", { id: "points" });
          }}
        />
      </label>

      {on && (
        <div className="flex flex-wrap items-center gap-2 border-t border-emerald-200/70 px-4 py-3 animate-in fade-in slide-in-from-top-1 duration-200 dark:border-emerald-900">
          <span className="mr-1 text-xs text-muted-foreground">Amount</span>
          <div className="flex items-center">
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="h-8 w-8 rounded-r-none"
              aria-label="Use fewer points"
              disabled={value <= 1}
              onClick={() => onChange(clamp(value - step))}
            >
              <Minus className="h-3.5 w-3.5" />
            </Button>
            <div className="relative">
              <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
                ₹
              </span>
              <Input
                aria-label="Points to use"
                type="number"
                inputMode="numeric"
                min={1}
                max={max}
                step={1}
                className="h-8 w-24 rounded-none border-x-0 pl-6 text-center tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                value={draft ?? String(value)}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={commitDraft}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitDraft();
                  }
                }}
              />
            </div>
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="h-8 w-8 rounded-l-none"
              aria-label="Use more points"
              disabled={value >= max}
              onClick={() => onChange(clamp(value + step))}
            >
              <Plus className="h-3.5 w-3.5" />
            </Button>
          </div>
          {value < max && (
            <Button type="button" variant="ghost" size="sm" className="h-8 text-xs" onClick={() => onChange(max)}>
              Use max ({inr(max)})
            </Button>
          )}
          <span className="ml-auto text-xs tabular-nums text-muted-foreground">
            {inr(availablePoints - value)} left after this
          </span>
        </div>
      )}

      {message && limits.limitedBy !== "BALANCE" && (
        <p className="flex items-start gap-1.5 border-t px-4 py-2.5 text-xs text-muted-foreground">
          <Info className="mt-0.5 h-3 w-3 shrink-0" />
          {message}
        </p>
      )}
    </div>
  );
}
