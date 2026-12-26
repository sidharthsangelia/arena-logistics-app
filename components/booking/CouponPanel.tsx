"use client";

/**
 * The coupon row on the review step (rewardsSystem.md section 18.2), above
 * "Use points" because the coupon comes off first.
 *
 * Three ways in: an auto-applied offer is already on when the step opens (the
 * customer can remove it); assigned offers sit as one-tap cards; any other code
 * is typed. A typed code is looked up by the server for the account checks;
 * whether it fits this booking is worked out here from the same pure rules the
 * booking transaction runs again.
 *
 * Applying a coupon yourself gets a quiet spark of confetti from the ticket.
 * An offer applied for you does not: nothing was done, so nothing celebrates.
 */

import { useEffect, useRef, useState, useTransition } from "react";
import { BadgePercent, Check, Loader2, Ticket, X } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { cn } from "@/lib/utils";
import { celebrate } from "@/lib/celebrate";
import { CountUp } from "@/components/rewards/CountUp";
import { checkCouponCodeAction } from "@/actions/rewards/checkCouponCode.action";
import type { CheckoutCoupon, CouponChoice } from "@/lib/rewards/checkout";
import { couponConditionsLine, couponEffectLabel, type CouponOffer } from "@/lib/rewards/coupons";

export function CouponPanel({
  coupon,
  problem,
  offers,
  boostPoints,
  onChoose,
  onRemove,
}: {
  coupon: CheckoutCoupon | null;
  problem: { choice: CouponChoice; message: string } | null;
  offers: { offer: CouponOffer; problem: string | null }[];
  /** Points a bonus points coupon adds to this booking. */
  boostPoints: number;
  onChoose: (choice: CouponChoice) => void;
  /** Remove the coupon in effect, auto-applied or chosen. */
  onRemove: () => void;
}) {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [checking, startCheck] = useTransition();
  const ticketRef = useRef<HTMLDivElement>(null);
  // Set when the customer picks or types a coupon; read once it is in effect.
  const chosenByUser = useRef(false);

  const choose = (choice: CouponChoice) => {
    chosenByUser.current = true;
    onChoose(choice);
  };

  const appliedId = coupon?.offer.id ?? null;
  useEffect(() => {
    if (appliedId && chosenByUser.current) {
      celebrate("spark", ticketRef.current);
      toast.success("Coupon applied", { id: "coupon" });
    }
    if (appliedId || problem) chosenByUser.current = false;
  }, [appliedId, problem]);

  const remove = () => {
    onRemove();
    toast("Coupon removed", { id: "coupon" });
  };

  const apply = () => {
    const typed = code.trim();
    if (!typed) return;
    setError(null);
    startCheck(async () => {
      const result = await checkCouponCodeAction(typed);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setCode("");
      choose({ offer: result.offer, code: result.code });
    });
  };

  // ── A coupon is on ──────────────────────────────────────────────────────
  if (coupon) {
    const bonus = coupon.offer.type === "BONUS_POINTS";
    return (
      <div
        ref={ticketRef}
        className="relative flex overflow-hidden rounded-lg border border-emerald-200 bg-emerald-50/50 animate-in fade-in zoom-in-[0.98] duration-300 dark:border-emerald-900 dark:bg-emerald-950/30"
      >
        {/* Stub */}
        <div className="flex w-14 shrink-0 items-center justify-center bg-emerald-100/70 dark:bg-emerald-900/40">
          <Ticket className="h-5 w-5 text-emerald-700 dark:text-emerald-400" />
        </div>
        {/* Perforation, with a notch top and bottom */}
        <div className="relative w-px border-l border-dashed border-emerald-300 dark:border-emerald-800">
          <span className="absolute -top-1.5 -left-1.5 h-3 w-3 rounded-full border border-emerald-200 bg-background dark:border-emerald-900" />
          <span className="absolute -bottom-1.5 -left-1.5 h-3 w-3 rounded-full border border-emerald-200 bg-background dark:border-emerald-900" />
        </div>

        <div className="min-w-0 flex-1 px-4 py-3">
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <p className="text-sm font-medium text-foreground">{coupon.offer.title}</p>
                {coupon.offer.code && (
                  <Badge variant="outline" className="border-emerald-300 bg-background font-mono text-[10px] tracking-wider dark:border-emerald-800">
                    {coupon.offer.code}
                  </Badge>
                )}
                {coupon.auto && (
                  <Badge variant="secondary" className="text-[10px]">
                    Applied for you
                  </Badge>
                )}
              </div>
              <p className="mt-0.5 flex items-center gap-1 text-sm font-medium text-emerald-700 dark:text-emerald-400">
                <Check className="h-3.5 w-3.5" />
                {bonus ? (
                  boostPoints > 0 ? (
                    <span>
                      <CountUp value={boostPoints} from={0} /> extra in points, unlocking on delivery
                    </span>
                  ) : (
                    couponEffectLabel(coupon.offer)
                  )
                ) : (
                  <span>
                    You save <CountUp value={coupon.discount} from={0} />
                  </span>
                )}
              </p>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="-mr-2 h-7 text-xs text-muted-foreground hover:text-foreground"
              onClick={remove}
            >
              Remove
            </Button>
          </div>
          {coupon.note && <p className="mt-2 text-xs text-muted-foreground">{coupon.note}</p>}
        </div>
      </div>
    );
  }

  const chips = offers.filter((o) => o.offer.kind === "ASSIGNED" || o.offer.kind === "AUTO");
  const usable = chips.filter((c) => c.problem === null).length;

  return (
    <div className="rounded-lg border bg-background px-4 py-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-medium text-foreground">
          <Ticket className="h-4 w-4 text-muted-foreground" />
          Coupon
        </div>
        {usable > 0 && (
          <span className="text-xs text-muted-foreground">
            {usable === 1 ? "1 offer for you" : `${usable} offers for you`}
          </span>
        )}
      </div>

      {/* A chosen coupon that does not fit this booking. */}
      {problem && (
        <div className="mt-3 flex items-start gap-2 rounded-md border border-dashed bg-muted/30 px-3 py-2 animate-in fade-in duration-200">
          <div className="min-w-0 flex-1">
            <p className="text-sm text-foreground">{problem.choice.offer.title}</p>
            <p className="text-xs text-muted-foreground">{problem.message}</p>
          </div>
          <Button type="button" variant="ghost" size="icon" className="h-7 w-7" aria-label="Remove coupon" onClick={remove}>
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      )}

      {chips.length > 0 && (
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {chips.map(({ offer, problem: chipProblem }) => {
            const conditions = couponConditionsLine(offer);
            return (
              <button
                key={offer.id}
                type="button"
                disabled={chipProblem !== null}
                onClick={() => choose({ offer, code: null })}
                className={cn(
                  "group flex items-start gap-2.5 rounded-md border px-3 py-2 text-left transition-all",
                  chipProblem
                    ? "cursor-not-allowed border-dashed opacity-60"
                    : "hover:-translate-y-px hover:border-emerald-300 hover:bg-emerald-50/50 hover:shadow-sm dark:hover:bg-emerald-950/30 dark:hover:border-emerald-800",
                )}
              >
                <BadgePercent
                  className={cn(
                    "mt-0.5 h-3.5 w-3.5 shrink-0",
                    chipProblem ? "text-muted-foreground" : "text-emerald-600 dark:text-emerald-400",
                  )}
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium text-foreground">{offer.title}</span>
                    {!chipProblem && (
                      <span className="shrink-0 text-[11px] font-medium text-emerald-700 opacity-0 transition-opacity group-hover:opacity-100 dark:text-emerald-400">
                        Apply
                      </span>
                    )}
                  </span>
                  <span className="block text-xs text-emerald-700 dark:text-emerald-400">{couponEffectLabel(offer)}</span>
                  {(chipProblem ?? conditions) && (
                    <span className="mt-0.5 block text-[11px] leading-snug text-muted-foreground">{chipProblem ?? conditions}</span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}

      <form
        className="mt-3"
        onSubmit={(e) => {
          e.preventDefault();
          e.stopPropagation();
          apply();
        }}
      >
        <InputGroup className="h-9" data-invalid={error ? true : undefined}>
          <InputGroupInput
            aria-label="Coupon code"
            aria-invalid={error ? true : undefined}
            placeholder="Have a code?"
            value={code}
            maxLength={24}
            autoCapitalize="characters"
            className="font-mono tracking-wider uppercase placeholder:font-sans placeholder:tracking-normal placeholder:normal-case"
            onChange={(e) => {
              setCode(e.target.value);
              setError(null);
            }}
          />
          <InputGroupAddon align="inline-end">
            <InputGroupButton type="submit" variant="secondary" size="xs" className="h-7 w-16 justify-center" disabled={checking || !code.trim()}>
              {checking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Apply"}
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
      </form>
      {error && <p className="mt-2 text-xs text-destructive animate-in fade-in slide-in-from-top-1 duration-200">{error}</p>}
    </div>
  );
}
