"use client";

import Image from "next/image";
import { ArrowRight, ChevronDown, Clock, FileText, Loader2, Star } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Skeleton } from "@/components/ui/skeleton";
import { useIsArenaOrg } from "@/hooks/useIsArenaOrg";
import { brandServiceName } from "@/lib/branding/serviceName";
import { carrierLogo, domesticCourierLogo } from "@/lib/carrierLogo";
import { sourcingAccountShortLabel } from "@/lib/rates/sourcingAccountLabels";
import type { RateQuote } from "@/lib/types";
import { cn } from "@/lib/utils";

import CourierAlternatives from "./CourierAlternatives";
import { RATE_VARIANTS, type RateVariant } from "./rateVariants";

// ---------------------------------------------------------------------------
// The rate card in the new look (UI_V2, docs/uiUxReview.md 7.2, D9).
//
// Same grid, same behaviour as RateResultCard; what changes is the hierarchy:
//   - the price is the largest thing on the card, with "incl. GST" under it;
//   - one card on the lane is "Best value" (lib/rates/bestValue.ts), drawn
//     with the Arena-blue ring and the gold star, the only gold on the page;
//   - Cheapest and Fastest are neutral tags, not a green and a purple pill;
//   - transit reads as days plus an estimated date;
//   - the breakdown and "Create quote" share one quiet footer instead of 10px
//     links scattered over the card.
//
// Every row has a fixed height so RateCardV2Skeleton can match it; only the
// tag row and the alternatives disclosure come and go with the data.
// ---------------------------------------------------------------------------

/** Whole rupees stay whole; anything with paise always shows two places. */
function money(amount: number, currency: string) {
  const digits = Number.isInteger(amount) ? 0 : 2;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(amount);
}

const etaFormat = new Intl.DateTimeFormat("en-IN", {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "Asia/Kolkata",
});

/** "5 days, est. Tue 30 Dec". Calendar days from today, as carriers quote them. */
function transitLabel(days: number) {
  if (days <= 0) return "Transit time on booking";
  const eta = new Date(Date.now() + days * 86_400_000);
  return `${days} day${days === 1 ? "" : "s"}, est. ${etaFormat.format(eta)}`;
}

function Tag({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 items-center gap-1 rounded-full border bg-background px-2 text-meta font-medium text-muted-foreground",
        className,
      )}
    >
      {children}
    </span>
  );
}

export default function RateResultCardV2({
  quote,
  isCheapest,
  isFastest,
  isBestValue,
  compareMode,
  isCompareSelected,
  isCompareDisabled,
  onClick,
  variant = "international",
  canGenerateQuote = true,
  alternatives,
  courierLabel,
  isAlternativeFastest,
  alternativeId,
  onBook,
  bookPending = false,
}: {
  quote: RateQuote;
  isCheapest: boolean;
  isFastest: boolean;
  isBestValue: boolean;
  compareMode: boolean;
  isCompareSelected: boolean;
  isCompareDisabled: boolean;
  onClick: () => void;
  variant?: RateVariant;
  canGenerateQuote?: boolean;
  alternatives?: RateQuote[];
  courierLabel?: string;
  isAlternativeFastest?: (quote: RateQuote) => boolean;
  alternativeId?: (quote: RateQuote) => string;
  /** Start a booking on this rate (docs/uiUxReview.md 7.11). Hidden when absent. */
  onBook?: () => void;
  bookPending?: boolean;
}) {
  const { showCarrierLogo, brandServiceNames } = RATE_VARIANTS[variant];
  const isArena = useIsArenaOrg();

  const displayName =
    brandServiceNames && !isArena ? brandServiceName(quote.productName) : quote.productName;
  // Arena staff only: which Aramex contract quoted this. See RateResultCard.
  const accountLabel = sourcingAccountShortLabel(quote.courierId);
  const logo =
    variant === "domestic" ? domesticCourierLogo(displayName) : carrierLogo(displayName);

  const isActionable = compareMode ? !isCompareDisabled : canGenerateQuote;
  const highlight = isBestValue && !compareMode;
  const showTags = !compareMode && (isBestValue || isCheapest || isFastest);

  return (
    <div
      data-slot="card"
      onClick={isActionable ? onClick : undefined}
      className={cn(
        "group/rate flex select-none flex-col overflow-hidden rounded-xl bg-card text-card-foreground shadow-raised ring-1 ring-border transition-[box-shadow,transform] duration-150",
        highlight && "ring-2 ring-primary",
        isCompareSelected && "ring-2 ring-primary bg-primary-soft/40",
        isActionable && "cursor-pointer hover:-translate-y-px hover:shadow-overlay",
        compareMode && isCompareDisabled && "cursor-not-allowed opacity-50",
      )}
    >
      <div className="px-5 pt-4 pb-4">
        {showTags && (
          <div className="mb-3 flex h-5 flex-wrap items-center gap-1.5">
            {isBestValue && (
              <Tag className="border-gold/40 bg-gold/10 text-foreground">
                <Star className="size-3 fill-gold text-gold" />
                Best value
              </Tag>
            )}
            {isCheapest && <Tag>Cheapest</Tag>}
            {isFastest && <Tag>Fastest</Tag>}
          </div>
        )}

        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex h-6 items-center gap-2">
              {showCarrierLogo && logo && (
                <Image
                  src={logo.src}
                  alt={logo.alt}
                  width={logo.width}
                  height={logo.height}
                  className={cn(
                    "h-5 w-auto shrink-0 object-contain",
                    variant === "domestic" ? "max-w-18" : "max-w-12",
                  )}
                />
              )}
              <h3 className="truncate text-heading text-foreground">{displayName}</h3>
            </div>
            <p className="mt-1.5 flex h-4.5 items-center gap-1.5 text-label text-muted-foreground">
              <Clock className="size-3.5 shrink-0" />
              {transitLabel(quote.tatDays)}
            </p>
            {isArena && (
              <div className="mt-2 flex flex-wrap items-center gap-1">
                <Badge variant="outline" className="text-meta font-medium">
                  {quote.vendorName}
                </Badge>
                {accountLabel && (
                  <Badge variant="outline" className="text-meta font-medium text-muted-foreground">
                    {accountLabel}
                  </Badge>
                )}
              </div>
            )}
          </div>

          <div className="flex shrink-0 items-start gap-3">
            <div className="text-right">
              <p className="h-7.5 text-title tabular-nums text-foreground">
                {money(quote.totalWithTax, quote.currency)}
              </p>
              <p className="h-4 text-meta text-subtle-foreground">incl. GST</p>
            </div>
            {compareMode && (
              <Checkbox
                checked={isCompareSelected}
                disabled={isCompareDisabled}
                onCheckedChange={() => !isCompareDisabled && onClick()}
                onClick={(e) => e.stopPropagation()}
                className="mt-1.5 size-4"
                aria-label={`Compare ${displayName}`}
              />
            )}
          </div>
        </div>
      </div>

      {!compareMode && alternatives && alternatives.length > 0 && (
        <div className="px-5 pb-4">
          <CourierAlternatives
            courierLabel={courierLabel ?? displayName}
            alternatives={alternatives}
            displayName={(q) =>
              brandServiceNames && !isArena ? brandServiceName(q.productName) : q.productName
            }
            quoteId={(q) => alternativeId?.(q) ?? `${q.vendorId}-${q.productName}-${q.totalWithTax}`}
            isFastest={isAlternativeFastest}
          />
        </div>
      )}

      {!compareMode && (
        <Collapsible className="mt-auto border-t bg-muted/30">
          <div className="flex h-10 items-center justify-between gap-3 px-5">
            {quote.charges.length > 0 ? (
              <CollapsibleTrigger
                className="group flex items-center gap-1 text-meta font-medium text-muted-foreground transition-colors hover:text-foreground"
                onClick={(e) => e.stopPropagation()}
              >
                Price breakdown
                <ChevronDown className="size-3.5 transition-transform group-data-[state=open]:rotate-180" />
              </CollapsibleTrigger>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-3">
              {canGenerateQuote && (
                <span className="flex items-center gap-1 text-meta font-medium text-primary opacity-80 transition-opacity group-hover/rate:opacity-100">
                  <FileText className="size-3.5" />
                  Create quote
                </span>
              )}
              {onBook && (
                <Button
                  type="button"
                  size="sm"
                  variant={highlight ? "default" : "outline"}
                  className="h-7 px-3 text-meta"
                  disabled={bookPending}
                  aria-label={`Book ${displayName}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onBook();
                  }}
                >
                  {bookPending ? <Loader2 className="size-3.5 animate-spin" /> : null}
                  Book
                  {!bookPending && <ArrowRight className="size-3.5" />}
                </Button>
              )}
            </div>
          </div>
          <CollapsibleContent onClick={(e) => e.stopPropagation()}>
            <dl className="space-y-1.5 px-5 pb-4">
              {quote.charges.map((charge, i) => (
                <div key={i} className="flex justify-between gap-4 text-label">
                  <dt className="text-muted-foreground">{charge.name}</dt>
                  <dd className="text-right tabular-nums text-foreground">
                    {money(charge.amount, charge.currency)}
                    {charge.taxAmount !== undefined && charge.taxAmount > 0 && (
                      <span className="ml-1.5 text-muted-foreground">
                        +{money(charge.taxAmount, charge.currency)} GST
                      </span>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          </CollapsibleContent>
        </Collapsible>
      )}
    </div>
  );
}

/** A card while rates load: same rows, same heights, without the tag row. */
export function RateCardV2Skeleton() {
  return (
    <div className="flex flex-col overflow-hidden rounded-xl bg-card shadow-raised ring-1 ring-border">
      <div className="flex items-start justify-between gap-4 px-5 py-4">
        <div className="min-w-0 flex-1">
          <div className="flex h-6 items-center gap-2">
            <Skeleton className="h-5 w-10" />
            <Skeleton className="h-4 w-36 max-w-full" />
          </div>
          <div className="mt-1.5 flex h-4.5 items-center">
            <Skeleton className="h-3.5 w-32" />
          </div>
        </div>
        <div className="flex flex-col items-end">
          <div className="flex h-7.5 items-center">
            <Skeleton className="h-6 w-24" />
          </div>
          <p className="h-4 text-meta text-subtle-foreground">incl. GST</p>
        </div>
      </div>
      <div className="flex h-10 items-center border-t bg-muted/30 px-5">
        <Skeleton className="h-3 w-24" />
      </div>
    </div>
  );
}
