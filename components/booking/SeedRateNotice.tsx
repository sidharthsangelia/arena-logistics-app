"use client";

import { Check, Info } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useIsArenaOrg } from "@/hooks/useIsArenaOrg";
import { brandServiceName } from "@/lib/branding/serviceName";
import { matchQuote, samePrice } from "@/lib/booking/priceCheck";
import { quoteKey } from "@/lib/booking/serviceOption";
import type { RateQuote } from "@/lib/types";
import type { ServiceOption } from "@/types/booking.types";
import { cn } from "@/lib/utils";

function inr(n: number): string {
  const digits = Number.isInteger(n) ? 0 : 2;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(n);
}

/**
 * The quote in a fresh list that is the customer's rate-card pick, and whether
 * it kept its price. Used by the Rates steps to preselect it when it did.
 */
export function seedRateMatch(quotes: readonly RateQuote[], seedRate: ServiceOption | null | undefined) {
  if (!seedRate) return null;
  const quote = matchQuote(quotes, seedRate);
  return { quote, samePrice: !!quote && samePrice(quote.totalWithTax, seedRate.price) };
}

/**
 * "Your rate" on the Rates step of a booking started from a rate card
 * (docs/uiUxReview.md 7.11). Three cases:
 *   - same price now: it is preselected, and this says so;
 *   - the price moved: nothing is selected until the customer accepts it here
 *     (always ask);
 *   - no longer offered for these details: pick another below.
 */
export function SeedRateNotice({
  seedRate,
  quotes,
  selectedKey,
  onUse,
}: {
  seedRate: ServiceOption;
  quotes: readonly RateQuote[];
  selectedKey: string | null;
  onUse: (quote: RateQuote) => void;
}) {
  const isArena = useIsArenaOrg();
  const name = isArena ? seedRate.productName : brandServiceName(seedRate.productName);
  const match = seedRateMatch(quotes, seedRate);
  if (!match) return null;

  const { quote } = match;
  const selected = !!quote && selectedKey !== null && selectedKey === quoteKey(quote);
  const tone = !quote ? "warning" : match.samePrice ? "neutral" : "warning";

  return (
    <div
      role="status"
      className={cn(
        "flex items-start gap-3 rounded-lg border px-4 py-3 text-sm",
        tone === "neutral"
          ? "border-primary/30 bg-primary/5 v2:border-0 v2:bg-primary-soft/60 v2:ring-1 v2:ring-primary/20"
          : "border-amber-300 bg-amber-50 v2:border-0 v2:bg-tone-warning/10 v2:ring-1 v2:ring-tone-warning/30",
      )}
    >
      {selected ? (
        <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
      ) : (
        <Info
          aria-hidden
          className={cn(
            "mt-0.5 size-4 shrink-0",
            tone === "neutral" ? "text-primary" : "text-amber-700 v2:text-tone-warning-foreground",
          )}
        />
      )}
      <div className="min-w-0 flex-1">
        <p className="font-medium text-foreground">Your rate: {name}</p>
        <p className="mt-0.5 text-muted-foreground">
          {!quote
            ? "This service is not offered for the details you entered. Pick another rate below."
            : match.samePrice
              ? `Still ${inr(quote.totalWithTax)}, the price on the rate card.${selected ? " It is selected for you." : ""}`
              : `It was ${inr(seedRate.price)} on the rate card. The carrier now quotes ${inr(quote.totalWithTax)} for these details.`}
        </p>
      </div>
      {quote && !selected && (
        <Button type="button" size="sm" variant={match.samePrice ? "outline" : "default"} onClick={() => onUse(quote)}>
          {match.samePrice ? "Use this rate" : `Use it at ${inr(quote.totalWithTax)}`}
        </Button>
      )}
    </div>
  );
}
