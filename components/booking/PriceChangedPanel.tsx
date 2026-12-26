"use client";

import { RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { PriceCheckFailure } from "@/lib/booking/priceCheck";

type PriceChanged = Extract<PriceCheckFailure, { kind: "PRICE_CHANGED" }>;

function inr(n: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n);
}

const LEG_LABEL = { service: "Shipping", firstMile: "Door pickup" } as const;

/**
 * Shown on Review when Pay was refused because the carrier's price moved
 * (lib/booking/requote.server.ts). Nothing was charged. The customer accepts
 * the new price, which becomes the one on screen, and presses Pay again; or
 * goes back to pick another rate. Either direction of change is asked about,
 * never applied quietly (docs/uiUxReview.md 7.11).
 *
 * No vendor or service name: this is a customer surface.
 */
export function PriceChangedPanel({
  change,
  onAccept,
  onBackToRates,
}: {
  change: PriceChanged;
  onAccept: () => void;
  onBackToRates: () => void;
}) {
  const was = change.changes.reduce((sum, c) => sum + c.was, 0);
  const now = change.changes.reduce((sum, c) => sum + Number(c.now.price), 0);
  const up = now > was;

  return (
    <section
      role="alert"
      aria-labelledby="price-changed-title"
      className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm dark:border-amber-900 dark:bg-amber-950/30 v2:rounded-xl v2:border-0 v2:bg-tone-warning/10 v2:ring-1 v2:ring-tone-warning/30"
    >
      <div className="flex items-start gap-3">
        <RefreshCw aria-hidden className="mt-0.5 size-4 shrink-0 text-amber-700 v2:text-tone-warning-foreground" />
        <div className="min-w-0 flex-1">
          <h3 id="price-changed-title" className="font-semibold text-foreground v2:text-label">
            The price changed
          </h3>
          <p className="mt-1 text-muted-foreground v2:text-body">
            We checked with the carrier just now and this booking costs{" "}
            {up ? "more" : "less"} than when you picked it. Nothing has been
            charged.
          </p>

          <dl className="mt-3 divide-y divide-border/60 rounded-md bg-background/70 ring-1 ring-border/60">
            {change.changes.map((c) => (
              <div key={c.leg} className="flex items-center justify-between gap-4 px-3 py-2">
                <dt className="text-muted-foreground">{LEG_LABEL[c.leg]}</dt>
                <dd className="flex items-baseline gap-2 tabular-nums">
                  <span className="text-muted-foreground line-through">{inr(c.was)}</span>
                  <span className="font-semibold text-foreground">{inr(Number(c.now.price))}</span>
                </dd>
              </div>
            ))}
          </dl>
          <p className="mt-2 text-xs text-muted-foreground v2:text-meta">
            Prices include tax. Any coupon or points are worked out again on the new price.
          </p>

          <div className="mt-4 flex flex-wrap gap-2">
            <Button type="button" size="sm" onClick={onAccept}>
              Accept new price
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={onBackToRates}>
              Back to rates
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
