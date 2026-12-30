"use client";

import Image from "next/image";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";
import {
  ChevronDown,
  Clock,
  FileText,
  Layers,
  Loader2,
  TrendingDown,
  Zap,
} from "lucide-react";
import { RateQuote } from "@/lib/types";
import { useIsArenaOrg } from "@/hooks/useIsArenaOrg";
import { carrierLogo, domesticCourierLogo } from "@/lib/carrierLogo";
import { brandServiceName } from "@/lib/branding/serviceName";
import { sourcingAccountShortLabel } from "@/lib/rates/sourcingAccountLabels";
import { RATE_VARIANTS, type RateVariant } from "./rateVariants";
import CourierAlternatives from "./CourierAlternatives";

interface Props {
  quote: RateQuote;
  rank: number;
  isCheapest: boolean;
  isFastest: boolean;
  compareMode: boolean;
  isCompareSelected: boolean;
  isCompareDisabled: boolean;
  viewMode: "grid" | "list";
  onClick: () => void;
  /**
   * Which calculator this card belongs to. Selects the variant preset
   * (logo, service-name branding) from RATE_VARIANTS. Defaults to
   * "international" so existing callers keep the international look.
   */
  variant?: RateVariant;
  /**
   * Whether this org may generate a quote from the card. Only Business
   * Associates and Arena staff can; standard orgs just view rates. When false,
   * the card isn't click-to-quote and the "Get quote" hint is hidden. Compare
   * selection is unaffected. Defaults to true so existing callers are unchanged.
   */
  canGenerateQuote?: boolean;
  /**
   * Other rates from the same courier on the same lane, cheapest first. When
   * present the card is the cheapest of its courier and these sit behind a
   * disclosure under it. Empty or omitted renders exactly the card that shipped
   * before merging existed, which is what keeps the international list
   * untouched.
   */
  alternatives?: RateQuote[];
  /** Courier heading for the disclosure copy, e.g. "Delhivery". */
  courierLabel?: string;
  /** True for the rate holding the "Fastest" badge, when it is a hidden one. */
  isAlternativeFastest?: (quote: RateQuote) => boolean;
  /** Stable React key for a hidden rate. */
  alternativeId?: (quote: RateQuote) => string;
  /** Start a booking on this rate (docs/uiUxReview.md 7.11). Hidden when absent. */
  onBook?: () => void;
  bookPending?: boolean;
}

// ─── vendor badge colours (visual cue per carrier) ──────────────────────────

const VENDOR_BADGE: Record<string, string> = {
  skart:
    "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/30 dark:text-blue-400 dark:border-blue-800",
  aramex:
    "bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-950/30 dark:text-orange-400 dark:border-orange-800",
  shipmozo:
    "bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/30 dark:text-teal-400 dark:border-teal-800",
  speedopost:
    "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/30 dark:text-indigo-400 dark:border-indigo-800",
  delipack:
    "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/30 dark:text-rose-400 dark:border-rose-800",
};

function vendorBadgeClass(id: string) {
  return VENDOR_BADGE[id] ?? "bg-muted text-muted-foreground border-border";
}

// ─── formatters ─────────────────────────────────────────────────────────────

function fmt(amount: number, currency: string) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

// ─── component ───────────────────────────────────────────────────────────────

export default function RateResultCard({
  quote,
  isCheapest,
  isFastest,
  compareMode,
  isCompareSelected,
  isCompareDisabled,
  viewMode,
  onClick,
  variant = "international",
  canGenerateQuote = true,
  alternatives,
  courierLabel,
  isAlternativeFastest,
  alternativeId,
  onBook,
  bookPending = false,
}: Props) {
  const { showCarrierLogo, brandServiceNames } = RATE_VARIANTS[variant];

  // Ring / border highlight logic. Emerald cue = best price (savings);
  // primary ring = selected for compare.
  const ringClass = isCompareSelected
    ? "ring-2 ring-primary bg-muted/40"
    : isCheapest && !compareMode
      ? "ring-2 ring-emerald-400 dark:ring-emerald-500"
      : "hover:ring-1 hover:ring-border";

  // In compare mode a card is actionable (selectable) unless the 3-pick cap
  // disables it. Outside compare mode, only quote-capable orgs can act — for
  // everyone else the card is a read-only rate view.
  const isActionable = compareMode ? !isCompareDisabled : canGenerateQuote;

  const stateClass =
    compareMode && isCompareDisabled
      ? "opacity-50 cursor-not-allowed"
      : isActionable
        ? "cursor-pointer"
        : "cursor-default";

  const isArena = useIsArenaOrg();

  // White-label a vendor's own-brand services as "Arena" for customers on
  // variants that opt in (international). Arena staff keep the raw name.
  // Display-only — never affects the persisted quote.
  const displayName =
    brandServiceNames && !isArena
      ? brandServiceName(quote.productName)
      : quote.productName;

  /**
   * WHICH Aramex contract quoted this rate. Arena staff only.
   *
   * Aramex is priced across several of Arena's accounts at different tariffs
   * and only the cheapest is shown, so without this an operator cannot tell a
   * direct-channel rate from a UPS-channel one — and they are billed on
   * different monthly invoices. Null for every other vendor, so nothing renders.
   *
   * Read off `courierId`, which is the same value that gets snapshotted onto
   * the shipment and decides which account the export is actually booked on.
   * See lib/aramex/accounts.ts.
   */
  const accountLabel = sourcingAccountShortLabel(quote.courierId);

  // Resolved from the DISPLAYED name, not the raw one, so the logo can never
  // contradict the label it sits next to: a white-labelled "Arena Direct" gets
  // the Arena logo, while the raw "ShipGlobal Direct" an Arena staffer sees
  // gets the ShipGlobal one.
  // Domestic has its own table and no Arena fallback: an unknown courier, or a
  // Shipmozo own-brand row, shows no logo at all.
  const logo =
    variant === "domestic" ? domesticCourierLogo(displayName) : carrierLogo(displayName);

  return (
    <Card
      className={cn(
        "transition-all select-none",
        ringClass,
        stateClass,
        compareMode ? "hover:ring-2 hover:ring-primary/40" : "hover:shadow-md",
        viewMode === "list" && "flex flex-row items-stretch",
      )}
      onClick={isActionable ? onClick : undefined}
    >
      {/* list-mode: left accent strip */}
      {viewMode === "list" && (
        <div
          className={cn(
            "w-1 shrink-0 rounded-l-lg",
            isCheapest && !compareMode ? "bg-primary" : "bg-transparent",
          )}
        />
      )}

      <div
        className={viewMode === "list" ? "flex flex-1 items-center" : "flex-1"}
      >
        <CardHeader
          className={cn("pb-2", viewMode === "list" && "flex-1 py-3")}
        >
          <div className="flex items-start justify-between gap-3">
            {/* ── left: badges + name + vendor ── */}
            <div className="min-w-0 flex-1 space-y-1.5">
              {!compareMode && (isCheapest || isFastest) && (
                <div className="flex flex-wrap gap-1.5">
                  {isCheapest && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-400">
                      <TrendingDown className="h-2.5 w-2.5" />
                      Cheapest
                    </span>
                  )}
                  {isFastest && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-violet-200 bg-violet-50 px-2 py-0.5 text-[10px] font-semibold text-violet-700 dark:border-violet-800 dark:bg-violet-950/30 dark:text-violet-400">
                      <Zap className="h-2.5 w-2.5" />
                      Fastest
                    </span>
                  )}
                </div>
              )}

              <div className="flex items-center gap-1.5">
                {showCarrierLogo && logo && (
                  <Image
                    src={logo.src}
                    alt={logo.alt}
                    width={logo.width}
                    height={logo.height}
                    // Domestic marks are mostly wide wordmarks; give them room
                    // to stay legible. International keeps its compact size.
                    className={cn(
                      "h-4 w-auto shrink-0 object-contain",
                      variant === "domestic" ? "max-w-16" : "max-w-10",
                    )}
                  />
                )}
                <h3 className="truncate text-sm font-semibold leading-tight text-foreground">
                  {displayName}
                </h3>
              </div>

              {isArena ? (
                <div className="flex flex-wrap items-center gap-1">
                  <Badge
                    variant="outline"
                    className={cn(
                      "w-fit text-[10px] font-medium",
                      vendorBadgeClass(quote.vendorId),
                    )}
                  >
                    {quote.vendorName}
                  </Badge>
                  {/*
                    Arena-staff-only, and inside the isArena branch for the same
                    reason the vendor badge is: it names how we sourced the rate.
                    Deliberately neutral styling rather than another colour —
                    the colour cue on this row already means "which vendor", and
                    a second palette competing with it would make the list
                    harder to scan, not easier.
                  */}
                  {accountLabel && (
                    <Badge
                      variant="outline"
                      className="w-fit text-[10px] font-medium text-muted-foreground"
                    >
                      {accountLabel}
                    </Badge>
                  )}
                </div>
              ) : null}
            </div>

            {/* ── right: price OR compare checkbox ── */}
            {compareMode ? (
              <div className="flex shrink-0 items-center pt-0.5">
                <Checkbox
                  checked={isCompareSelected}
                  disabled={isCompareDisabled}
                  onCheckedChange={() => !isCompareDisabled && onClick()}
                  onClick={(e) => e.stopPropagation()}
                  className="h-4 w-4"
                />
              </div>
            ) : (
              <div className="shrink-0 text-right">
                <p className="text-lg font-bold text-foreground">
                  {fmt(quote.totalWithTax, quote.currency)}
                </p>
                <p className="text-[10px] text-muted-foreground">incl. tax</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {fmt(quote.totalWithoutTax, quote.currency)}{" "}
                  <span className="text-[10px] text-muted-foreground">
                    excl.
                  </span>
                </p>
              </div>
            )}
          </div>

          {/* ── meta row ── */}
          <div className="mt-1.5 flex items-center gap-3 text-xs text-muted-foreground">
            <span className="flex items-center gap-1">
              <Clock className="h-3 w-3" />
              {quote.tatDays > 0
                ? `${quote.tatDays} day${quote.tatDays !== 1 ? "s" : ""}`
                : "TAT TBD"}
            </span>
            <span className="flex items-center gap-1">
              <Layers className="h-3 w-3" />
              {quote.charges.length} charge
              {quote.charges.length !== 1 ? "s" : ""}
            </span>
            {!compareMode && (canGenerateQuote || onBook) && (
              <span className="ml-auto flex items-center gap-2">
                {canGenerateQuote && (
                  <span className="flex items-center gap-1 text-primary">
                    <FileText className="h-3 w-3" />
                    <span className="text-[10px]">Get quote</span>
                  </span>
                )}
                {onBook && (
                  // A text action at the row's own height, like "Get quote",
                  // so the card is exactly as tall as its loading skeleton.
                  <button
                    type="button"
                    disabled={bookPending}
                    className="flex items-center gap-1 rounded text-[10px] font-semibold text-primary hover:underline disabled:opacity-60"
                    onClick={(e) => {
                      e.stopPropagation();
                      onBook();
                    }}
                  >
                    {bookPending && <Loader2 className="h-3 w-3 animate-spin" />}
                    Book this rate
                  </button>
                )}
              </span>
            )}
          </div>
        </CardHeader>

        {/* ── other rates from this courier ──
            Hidden in compare mode: a compare selection is over the cards on the
            list, and a second selectable list inside one of them would make
            "which three am I comparing" ambiguous. */}
        {!compareMode && alternatives && alternatives.length > 0 && (
          <CardContent className="pt-0">
            <CourierAlternatives
              courierLabel={courierLabel ?? displayName}
              alternatives={alternatives}
              displayName={(q) =>
                brandServiceNames && !isArena
                  ? brandServiceName(q.productName)
                  : q.productName
              }
              quoteId={(q) =>
                alternativeId?.(q) ??
                `${q.vendorId}-${q.productName}-${q.totalWithTax}`
              }
              isFastest={isAlternativeFastest}
            />
          </CardContent>
        )}

        {/* ── charges collapsible (grid view only) ── */}
        {!compareMode && viewMode === "grid" && quote.charges.length > 0 && (
          <CardContent className="pt-0">
            <Separator className="mb-2" />
            <Collapsible>
              <CollapsibleTrigger
                className="group flex items-center gap-1 text-[10px] text-muted-foreground transition-colors hover:text-foreground"
                onClick={(e) => e.stopPropagation()}
              >
                <ChevronDown className="h-3 w-3 transition-transform group-data-[state=open]:rotate-180" />
                View charge breakdown
              </CollapsibleTrigger>
              <CollapsibleContent>
                <div className="mt-2.5 space-y-1.5">
                  {quote.charges.map((charge, i) => (
                    <div key={i} className="flex justify-between text-xs">
                      <span className="text-muted-foreground">
                        {charge.name}
                      </span>
                      <div className="text-right">
                        <span className="font-medium text-foreground">
                          {fmt(charge.amount, charge.currency)}
                        </span>
                        {charge.taxAmount !== undefined &&
                          charge.taxAmount > 0 && (
                            <span className="ml-1.5 text-muted-foreground">
                              (+{fmt(charge.taxAmount, charge.currency)} tax)
                            </span>
                          )}
                      </div>
                    </div>
                  ))}
                </div>
              </CollapsibleContent>
            </Collapsible>
          </CardContent>
        )}
      </div>
    </Card>
  );
}
