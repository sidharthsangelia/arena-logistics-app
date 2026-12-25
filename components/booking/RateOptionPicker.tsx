"use client";

/**
 * RateOptionPicker
 *
 * Interactive carrier picker shared by the international service step, the
 * domestic first-mile step and the domestic service step (which additionally
 * splits the list into Surface and Air tabs via `splitByMode` — see
 * lib/booking/serviceMode.ts). Takes the raw RateQuote list (which carries the
 * full charge breakdown) so it can show sortable, filterable, squarish cards
 * with an expandable "what am I paying for" breakdown — while the parent step
 * still persists the slim ServiceOption on select.
 *
 * Inspired by components/rate-calculator/RateResultCard.tsx, rebuilt for the
 * booking wizard's single-select flow (radio semantics, not compare/quote).
 */

import { useMemo, useState } from "react";
import Image from "next/image";
import {
  Clock,
  TrendingDown,
  Zap,
  ChevronDown,
  CheckCircle2,
  LayoutGrid,
  List,
  Layers,
  Plane,
  SearchX,
  Truck,
  Gift,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import type { RateQuote } from "@/lib/types";
import type { ServiceOption } from "@/types/booking.types";
import { useIsArenaOrg } from "@/hooks/useIsArenaOrg";
import { carrierLogo, domesticCourierLogo } from "@/lib/carrierLogo";
import { brandServiceName } from "@/lib/branding/serviceName";
import { classifyServiceMode, type ServiceMode } from "@/lib/booking/serviceMode";
import { arenaVendorFamily, groupQuotesByCourier, type CourierGroup } from "@/lib/rates/courierGroups";
import CourierAlternatives from "@/components/rate-calculator/CourierAlternatives";
import { estimatePointsForQuote, type RewardsEstimateContext } from "@/lib/rewards/estimate";

/** Which logo table a card uses. See RateOptionCard. */
export type RateLogoSource = "international" | "domestic";

/** Where "Earn about ₹X" gets its numbers. Null or absent hides it. */
export interface RateEarnEstimate {
  ctx: RewardsEstimateContext;
  mode: "DOMESTIC" | "INTERNATIONAL";
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Stable identity for a quote — matches ServiceOption.productCode upstream.
 *
 * `courierId` is in the key because Arena staff booking on a customer's behalf
 * see one row per sourcing account (lib/rates/sourcingAccounts.ts), and two
 * Aramex accounts return the same vendor and product name at different prices.
 * Without it those two rows share an identity and picking one selects the
 * other — which, for the account that gets billed, is the exact confusion this
 * whole feature exists to avoid.
 */
export function quoteKey(q: RateQuote): string {
  return `${q.vendorId}-${q.productName}-${q.courierId ?? ""}-${q.totalWithTax}`;
}

/** RateQuote → the slim ServiceOption the booking form persists on select. */
export function quoteToServiceOption(q: RateQuote): ServiceOption {
  return {
    vendorId: q.vendorId,
    vendorName: q.vendorName,
    productCode: quoteKey(q),
    productName: q.productName,
    transitDays: q.tatDays ?? 0,
    price: q.totalWithTax,
    currency: q.currency ?? "INR",
    courierId: q.courierId ?? null,

    // The breakdown travels with the selection. It ends up in
    // Shipment.chargesSnapshot and is what the tax invoice itemises; without
    // it every invoice prints one lump service line for the whole total.
    // Markup is already inside these amounts.
    charges: (q.charges ?? []).map((c) => ({
      name: c.name,
      amount: c.amount,
      currency: c.currency,
      taxAmount: c.taxAmount,
    })),
  };
}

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

function money(amount: number, currency: string, dp = 0) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    minimumFractionDigits: dp,
    maximumFractionDigits: dp,
  }).format(amount);
}

type SortKey = "price-asc" | "price-desc" | "tat-asc";
type ViewMode = "grid" | "list";

const SORT_LABEL: Record<SortKey, string> = {
  "price-asc": "Cheapest first",
  "price-desc": "Priciest first",
  "tat-asc": "Fastest first",
};

/** Surface/air tabs, plus the combined view for comparing across both. */
type ModeTab = ServiceMode | "all";

// ---------------------------------------------------------------------------
// Card
// ---------------------------------------------------------------------------

function RateOptionCard({
  quote,
  selected,
  isCheapest,
  isFastest,
  tatSuffix,
  showCarrierLogo,
  mode,
  onSelect,
  alternatives,
  courierLabel,
  fastestKey,
  onSelectAlternative,
  earnEstimate,
  logoSource = "international",
}: {
  quote: RateQuote;
  earnEstimate?: RateEarnEstimate | null;
  logoSource?: RateLogoSource;
  selected: boolean;
  isCheapest: boolean;
  isFastest: boolean;
  tatSuffix?: string;
  showCarrierLogo?: boolean;
  /** Set only where surface/air applies (domestic). Renders the mode chip. */
  mode?: ServiceMode;
  onSelect: () => void;
  /**
   * Other rates from the same courier, cheapest first. Selectable, because on
   * this surface a rate is something the customer BUYS: a slab they cannot pick
   * is a slab we should not have shown them.
   */
  alternatives?: RateQuote[];
  /** Courier heading for the disclosure copy. */
  courierLabel?: string;
  fastestKey?: string | null;
  onSelectAlternative?: (quote: RateQuote) => void;
}) {
  const tax = quote.totalWithTax - quote.totalWithoutTax;
  const hasCharges = quote.charges.length > 0;
  const isArena = useIsArenaOrg();
  // Same maths the booking freezes, on the price shown. "About" because points
  // used or a coupon at checkout (later phases) lower it.
  const earnPoints = earnEstimate
    ? estimatePointsForQuote(quote, earnEstimate.ctx, earnEstimate.mode)
    : 0;

  // White-label a vendor's own-brand services as "Arena" for customers on the
  // international service step. Arena staff and the domestic first-mile step
  // (no carrier logo) keep the raw name. Display-only — the persisted
  // ServiceOption still carries the raw productName.
  const displayName =
    showCarrierLogo && !isArena
      ? brandServiceName(quote.productName)
      : quote.productName;

  // Resolved from the DISPLAYED name so the logo always matches the label. A
  // white-labelled "Arena Direct" must not sit next to a ShipGlobal logo.
  // Domestic uses the courier table (Delhivery, XpressBees, ...) with no Arena
  // fallback, exactly as the domestic rate calculator does: an unknown courier
  // or a sourcing vendor's own-brand row shows no logo. carrierLogo only knows
  // the international carriers and falls back to Arena for everything else,
  // which is why every domestic card used to show the Arena logo.
  const logo =
    logoSource === "domestic" ? domesticCourierLogo(displayName) : carrierLogo(displayName);

  return (
    <div
      className={cn(
        "flex flex-col overflow-hidden rounded-xl border bg-card transition-all",
        selected
          ? "border-primary ring-1 ring-primary"
          : "hover:border-primary/40 hover:shadow-sm",
      )}
    >
      {/* Selectable region */}
      <button
        type="button"
        onClick={onSelect}
        className="flex flex-1 flex-col gap-3 p-4 text-left"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1.5">
            {(isCheapest || isFastest || mode) && (
              <div className="flex flex-wrap gap-1.5">
                {mode && (
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold",
                      mode === "air"
                        ? "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-800 dark:bg-sky-950/30 dark:text-sky-400"
                        : "border-border bg-muted text-muted-foreground",
                    )}
                  >
                    {mode === "air" ? (
                      <Plane className="h-2.5 w-2.5" />
                    ) : (
                      <Truck className="h-2.5 w-2.5" />
                    )}
                    {mode === "air" ? "Air" : "Surface"}
                  </span>
                )}
                {isCheapest && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-400">
                    <TrendingDown className="h-2.5 w-2.5" />
                    Best price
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
                  className="h-4 w-auto max-w-10 shrink-0 object-contain"
                />
              )}
              <h3 className="truncate text-sm font-semibold leading-tight text-foreground">
                {displayName}
              </h3>
            </div>
            {isArena && (
              <Badge
                variant="outline"
                className={cn("w-fit text-[10px] font-medium", vendorBadgeClass(quote.vendorId))}
              >
                {quote.vendorName}
              </Badge>
            )}
          </div>

          {/* Radio-style select indicator */}
          <div
            className={cn(
              "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition-all",
              selected
                ? "border-primary bg-primary text-primary-foreground"
                : "border-muted-foreground/30",
            )}
          >
            {selected && <CheckCircle2 className="h-3.5 w-3.5" />}
          </div>
        </div>

        <div className="mt-auto flex items-end justify-between gap-3">
          <div className="flex flex-col gap-1 text-xs text-muted-foreground">
            <span className="flex items-center gap-1">
              <Clock className="h-3 w-3" />
              {quote.tatDays > 0
                ? `${quote.tatDays} day${quote.tatDays !== 1 ? "s" : ""}${tatSuffix ? ` ${tatSuffix}` : ""}`
                : "Transit time on confirmation"}
            </span>
            {hasCharges && (
              <span className="flex items-center gap-1">
                <Layers className="h-3 w-3" />
                {quote.charges.length} charge{quote.charges.length !== 1 ? "s" : ""}
              </span>
            )}
          </div>

          <div className="shrink-0 text-right">
            <p className="text-lg font-bold leading-none text-foreground">
              {money(quote.totalWithTax, quote.currency)}
            </p>
            <p className="mt-1 text-[10px] text-muted-foreground">
              incl. GST
              {tax > 0 && (
                <> · {money(quote.totalWithoutTax, quote.currency)} excl.</>
              )}
            </p>
            {earnPoints > 0 && (
              <p className="mt-1 inline-flex items-center gap-1 text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
                <Gift className="h-2.5 w-2.5" />
                Earn about {money(earnPoints, "INR")} in points
              </p>
            )}
          </div>
        </div>
      </button>

      {/* Charge breakdown — kept OUTSIDE the button so it never triggers select */}
      {hasCharges && (
        <div className="px-4 pb-3">
          <Separator className="mb-2" />
          <Collapsible>
            <CollapsibleTrigger className="group flex items-center gap-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground">
              <ChevronDown className="h-3 w-3 transition-transform group-data-[state=open]:rotate-180" />
              View charge breakdown
            </CollapsibleTrigger>
            <CollapsibleContent>
              <div className="mt-2 space-y-1.5">
                {quote.charges.map((charge, i) => (
                  <div key={i} className="flex justify-between gap-3 text-xs">
                    <span className="text-muted-foreground">{charge.name}</span>
                    <span className="text-right font-medium text-foreground">
                      {money(charge.amount, charge.currency, 2)}
                      {charge.taxAmount !== undefined && charge.taxAmount > 0 && (
                        <span className="ml-1.5 font-normal text-muted-foreground">
                          (+{money(charge.taxAmount, charge.currency, 2)} tax)
                        </span>
                      )}
                    </span>
                  </div>
                ))}
                <Separator className="my-1.5" />
                <div className="flex justify-between text-xs font-semibold">
                  <span>Total incl. GST</span>
                  <span>{money(quote.totalWithTax, quote.currency, 2)}</span>
                </div>
              </div>
            </CollapsibleContent>
          </Collapsible>
        </div>
      )}

      {/* Other rates from this courier — outside the select button, same as the
          breakdown above, so choosing one of them never reads as choosing the
          card it sits under. */}
      {alternatives && alternatives.length > 0 && (
        <div className="px-4 pb-3">
          <CourierAlternatives
            courierLabel={courierLabel ?? displayName}
            alternatives={alternatives}
            displayName={(q) =>
              showCarrierLogo && !isArena
                ? brandServiceName(q.productName)
                : q.productName
            }
            quoteId={quoteKey}
            isFastest={(q) => quoteKey(q) === fastestKey}
            // Closed by default with no exception for the current selection:
            // the picker rotates a chosen rate onto the card (see
            // displayGroups), so what is in here is never what was picked.
            onSelect={onSelectAlternative}
          />
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Picker (toolbar + grid)
// ---------------------------------------------------------------------------

interface Props {
  quotes: RateQuote[];
  /** ServiceOption.productCode of the current selection, or null. */
  selectedKey: string | null;
  onSelect: (quote: RateQuote) => void;
  /** Words appended after the transit-day count, e.g. "to hub". */
  tatSuffix?: string;
  /** International only. The domestic first-mile step shows no carrier logo. */
  showCarrierLogo?: boolean;
  /**
   * Domestic only. Splits the list into Surface and Air tabs and puts a mode
   * chip on every card. A domestic route returns 15-16 products in one list,
   * and the mode is the axis people actually choose on.
   */
  splitByMode?: boolean;
  /**
   * Domestic only. Collapses each courier to its cheapest rate and puts the
   * rest behind a disclosure on the card. A domestic lane returns fifteen-odd
   * rows that are four or five couriers at different weight slabs, which is a
   * wall of near-duplicates to read at the moment of buying.
   *
   * Off for international, where the rows are genuinely different services,
   * and off for the first-mile leg, whose list is short enough to read whole.
   */
  mergeByCourier?: boolean;
  /** "Earn about ₹X" on each card, when the rewards program is on. */
  earnEstimate?: RateEarnEstimate | null;
  /** "domestic" for courier logos (Delhivery, XpressBees, ...). Defaults to international. */
  logoSource?: RateLogoSource;
}

export function RateOptionPicker({
  quotes,
  selectedKey,
  onSelect,
  tatSuffix,
  showCarrierLogo,
  splitByMode,
  mergeByCourier,
  earnEstimate,
  logoSource,
}: Props) {
  const [sortBy, setSortBy] = useState<SortKey>("price-asc");
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [viewMode, setViewMode] = useState<ViewMode>("grid");

  // Carrier filter chips are labelled by the sourcing vendor, so they only
  // render for Arena staff. Customers never see the vendor axis.
  const isArena = useIsArenaOrg();

  // Unique carriers for the filter chips (stable across sort).
  const carriers = useMemo(
    () => [...new Map(quotes.map((q) => [q.vendorId, q.vendorName])).entries()],
    [quotes],
  );

  // Badge IDs from the FULL list, so "Best price"/"Fastest" stay put under
  // filtering and sorting.
  const cheapestKey = useMemo(() => {
    if (!quotes.length) return null;
    return quoteKey(quotes.reduce((a, b) => (a.totalWithTax <= b.totalWithTax ? a : b)));
  }, [quotes]);

  const fastestKey = useMemo(() => {
    const withTat = quotes.filter((q) => q.tatDays > 0);
    if (!withTat.length) return null;
    return quoteKey(withTat.reduce((a, b) => (a.tatDays <= b.tatDays ? a : b)));
  }, [quotes]);

  // Mode per quote, resolved once. Off entirely for international, where every
  // option flies and the split would say nothing.
  const modeByKey = useMemo(() => {
    if (!splitByMode) return null;
    return new Map(
      quotes.map((q) => [quoteKey(q), classifyServiceMode(q.productName)]),
    );
  }, [quotes, splitByMode]);

  const modeCounts = useMemo(() => {
    const counts: Record<ServiceMode, number> = { surface: 0, air: 0 };
    if (!modeByKey) return counts;
    for (const mode of modeByKey.values()) counts[mode] += 1;
    return counts;
  }, [modeByKey]);

  // Tabs only earn their space when both modes are actually on offer.
  const showModeTabs = Boolean(modeByKey) && modeCounts.surface > 0 && modeCounts.air > 0;

  // Open on the tab holding the current selection (someone stepping back into
  // the wizard should see what they picked), otherwise on Surface — the
  // cheaper, far more common half of a domestic list.
  const [modeTab, setModeTab] = useState<ModeTab>(() => {
    const selectedMode = selectedKey ? modeByKey?.get(selectedKey) : undefined;
    return selectedMode ?? "surface";
  });

  // A refetch (COD toggle, refresh) can return a list with nothing in the open
  // tab. Derive the shown tab rather than correcting state after the fact, so
  // the combined view stands in for an empty one without an extra render.
  const activeTab: ModeTab =
    modeTab !== "all" && modeCounts[modeTab] === 0 ? "all" : modeTab;

  const processed = useMemo(() => {
    const result = quotes.filter((q) => {
      if (hidden.has(q.vendorId)) return false;
      if (!modeByKey || !showModeTabs || activeTab === "all") return true;
      return modeByKey.get(quoteKey(q)) === activeTab;
    });
    result.sort((a, b) => {
      switch (sortBy) {
        case "price-asc":
          return a.totalWithTax - b.totalWithTax;
        case "price-desc":
          return b.totalWithTax - a.totalWithTax;
        case "tat-asc":
          return (a.tatDays || 9999) - (b.tatDays || 9999);
        default:
          return 0;
      }
    });
    return result;
  }, [quotes, hidden, sortBy, modeByKey, showModeTabs, activeTab]);

  /**
   * One entry per rendered card, in the order `processed` produced.
   *
   * Not merging yields one group per quote, so the render below is one code
   * path and the international and first-mile lists are byte-for-byte what they
   * were. Mode is already the tab axis here, so the grouping does not split on
   * it again — inside the Surface tab every quote is surface anyway, and in the
   * "All" tab the mode chip on each card still says which is which.
   */
  const groups = useMemo<CourierGroup<RateQuote>[]>(() => {
    if (!mergeByCourier) {
      return processed.map((quote) => ({
        key: quoteKey(quote),
        label: quote.productName,
        mode: null,
        best: quote,
        alternatives: [],
        size: 1,
      }));
    }

    return groupQuotesByCourier(processed, {
      // Read from the name the viewer sees, so a group heading can never print
      // a sourcing vendor's brand. See lib/rates/courierFamily.ts.
      displayName: (q) =>
        showCarrierLogo && !isArena
          ? brandServiceName(q.productName)
          : q.productName,
      // Surface and air stay separate groups even though the tabs already
      // split them. Inside a mode tab that changes nothing, and in the "All"
      // tab it is the difference between "Delhivery" meaning the truck and
      // "Delhivery" meaning the flight: merged, the cheaper truck would always
      // win and bury the only fast option that courier offers. Each card keeps
      // its mode chip, so two same-named groups there read correctly.
      splitByMode: true,
      // Staff see each sourcing vendor's freight on its own card.
      familyOverride: isArena ? arenaVendorFamily : undefined,
    });
  }, [processed, mergeByCourier, showCarrierLogo, isArena]);

  /**
   * THE CARD ALWAYS SHOWS THE RATE THAT IS SELECTED.
   *
   * A group's representative is its cheapest rate, but the customer may pick a
   * dearer slab out of the disclosure. Leaving the cheapest on the card then
   * produces a card that looks chosen while naming a price the customer did not
   * choose, and collapsing the disclosure hides the difference entirely — a
   * confusion that ends in someone believing they bought the cheaper one.
   *
   * So the chosen rate is rotated into the card position and the cheapest drops
   * into the disclosure. Only the ORDER inside a group changes; no rate is
   * added, removed, or repriced, and a group nobody has picked from is
   * untouched.
   */
  const displayGroups = useMemo<CourierGroup<RateQuote>[]>(() => {
    if (!selectedKey) return groups;

    return groups.map((group) => {
      const chosenIndex = group.alternatives.findIndex(
        (q) => quoteKey(q) === selectedKey,
      );
      if (chosenIndex === -1) return group;

      const chosen = group.alternatives[chosenIndex];
      const rest = [
        group.best,
        ...group.alternatives.filter((_, i) => i !== chosenIndex),
      ].sort((a, b) => a.totalWithTax - b.totalWithTax);

      return { ...group, best: chosen, alternatives: rest };
    });
  }, [groups, selectedKey]);

  const toggleCarrier = (id: string) =>
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  // Toolbar + cards + footer. Rendered on its own when there is nothing to
  // split, or inside the Surface/Air tab panel when there is.
  const results = (
    <>
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {isArena &&
            carriers.length > 1 &&
            carriers.map(([id, name]) => {
              const on = !hidden.has(id);
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => toggleCarrier(id)}
                  className={cn(
                    "rounded-full border px-3 py-1 text-xs transition-colors",
                    on
                      ? "border-primary/40 bg-primary/5 text-foreground"
                      : "border-border text-muted-foreground line-through hover:bg-muted",
                  )}
                >
                  {name}
                </button>
              );
            })}
        </div>

        <div className="flex items-center gap-2">
          <Select value={sortBy} onValueChange={(v) => setSortBy(v as SortKey)}>
            <SelectTrigger className="h-9 w-40 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(SORT_LABEL) as SortKey[]).map((k) => (
                <SelectItem key={k} value={k} className="text-xs">
                  {SORT_LABEL[k]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <div className="flex items-center rounded-md border p-0.5">
            <button
              type="button"
              onClick={() => setViewMode("grid")}
              aria-label="Grid view"
              className={cn(
                "flex h-7 w-7 items-center justify-center rounded transition-colors",
                viewMode === "grid" ? "bg-muted text-foreground" : "text-muted-foreground",
              )}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode("list")}
              aria-label="List view"
              className={cn(
                "flex h-7 w-7 items-center justify-center rounded transition-colors",
                viewMode === "list" ? "bg-muted text-foreground" : "text-muted-foreground",
              )}
            >
              <List className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Cards */}
      {processed.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed py-10 text-center">
          <SearchX className="h-6 w-6 text-muted-foreground" />
          <p className="text-sm font-medium">No carriers match your filters</p>
          <p className="text-xs text-muted-foreground">
            {showModeTabs && activeTab !== "all"
              ? "Try the other tab, or turn a carrier back on to see its rates."
              : "Turn a carrier back on to see its rates."}
          </p>
        </div>
      ) : (
        <div className={cn(viewMode === "grid" ? "grid gap-3 sm:grid-cols-2" : "flex flex-col gap-3")}>
          {displayGroups.map((group) => {
            const quote = group.best;
            const key = quoteKey(quote);
            return (
              <RateOptionCard
                key={group.key}
                quote={quote}
                // The chosen rate has already been rotated onto the card by
                // displayGroups, so this is a plain identity check and the card
                // can never claim a price the customer did not pick.
                selected={selectedKey === key}
                isCheapest={key === cheapestKey}
                isFastest={key === fastestKey}
                tatSuffix={tatSuffix}
                showCarrierLogo={showCarrierLogo}
                mode={modeByKey?.get(key)}
                onSelect={() => onSelect(quote)}
                alternatives={group.alternatives}
                courierLabel={group.label}
                fastestKey={fastestKey}
                onSelectAlternative={onSelect}
                earnEstimate={earnEstimate}
                logoSource={logoSource}
              />
            );
          })}
        </div>
      )}

      <p className="text-center text-xs text-muted-foreground">
        {mergeByCourier
          ? `${displayGroups.length} courier${groups.length !== 1 ? "s" : ""}, ${processed.length} rate${processed.length !== 1 ? "s" : ""}`
          : `${processed.length} of ${quotes.length} option${quotes.length !== 1 ? "s" : ""} shown`}{" "}
        · Prices include GST
      </p>
    </>
  );

  if (!showModeTabs) return <div className="space-y-4">{results}</div>;

  return (
    <Tabs
      value={activeTab}
      onValueChange={(v) => setModeTab(v as ModeTab)}
      className="w-full gap-3"
    >
      <TabsList className="h-9 w-full sm:w-fit">
        <TabsTrigger value="surface" className="gap-1.5">
          <Truck aria-hidden />
          Surface
          <span className="text-xs text-muted-foreground">{modeCounts.surface}</span>
        </TabsTrigger>
        <TabsTrigger value="air" className="gap-1.5">
          <Plane aria-hidden />
          Air
          <span className="text-xs text-muted-foreground">{modeCounts.air}</span>
        </TabsTrigger>
        <TabsTrigger value="all" className="gap-1.5">
          All
          <span className="text-xs text-muted-foreground">{quotes.length}</span>
        </TabsTrigger>
      </TabsList>

      <p className="text-xs text-muted-foreground">
        {activeTab === "air"
          ? "Air services fly between hubs. Fastest, and priced accordingly."
          : activeTab === "surface"
            ? "Surface services move by road. Slower, and the cheaper option on most routes."
            : "Surface and air together, so you can weigh speed against price."}
      </p>

      {/* value tracks the active tab, so the panel is always the live one. */}
      <TabsContent value={activeTab} className="space-y-4">
        {results}
      </TabsContent>
    </Tabs>
  );
}
