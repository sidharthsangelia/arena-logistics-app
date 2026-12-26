"use client";

/**
 * RateResultsList.tsx
 *
 * RESPONSIBILITY
 * --------------
 * Renders the toolbar (sort, carrier filters, view toggle, compare button)
 * and the cards grid/list. It does NOT own compare state, sort state, or
 * sheet state — those live in the Zustand store.
 *
 * STATE OWNERSHIP AFTER REFACTOR
 * --------------------------------
 * All state previously held in useState hooks here is now in the store:
 *
 *   sortBy            → ui.slice
 *   activeCarriers    → ui.slice
 *   viewMode          → ui.slice
 *   compareMode       → compare.slice
 *   compareIds        → compare.slice
 *   selectedQuote     → quoteSheet.slice
 *   sheetOpen         → quoteSheet.slice
 *
 * This component is now only responsible for:
 *   - Computing derived data (filtered + sorted quotes, stats, badge IDs)
 *   - Rendering the toolbar and cards
 *   - Delegating interactions to store actions
 *
 * MEMOIZATION NOTES
 * -----------------
 * `useMemo` is used for:
 *   - `carriers` — depends only on quotes; stable across sort/filter changes
 *   - `processed` — expensive sort+filter; only recomputes when inputs change
 *   - `cheapestId` / `fastestId` — stable badge IDs; must not change on sort
 *   - `stats` — summary bar values
 *
 * Individual cards are NOT wrapped in React.memo here because RateResultCard
 * only re-renders when its own props change, and the key props
 * (isCheapest, isFastest, compareMode, isCompareSelected, isCompareDisabled)
 * are all derived from stable primitive comparisons. If profiling shows a
 * problem, add memo to RateResultCard directly.
 */

import { useMemo } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

import { AlertTriangle } from "lucide-react";

import { useAppStore } from "@/store";
import { useIsArenaOrg } from "@/hooks/useIsArenaOrg";
import { useCanGenerateQuote } from "@/hooks/useCanGenerateQuote";
import { useStartBooking } from "@/components/booking/useStartBooking";
import { rateSeedFrom } from "@/lib/booking/seed";
import type { RateQuote } from "@/lib/types";
import RateResultCard from "./RateResultCard";
import RateResultCardV2 from "./RateResultCardV2";
import { pickBestValue } from "@/lib/rates/bestValue";
import { useUiV2 } from "@/lib/ui/uiV2Store";
import ComparePanel from "./ComparePanel";
import QuoteSheet from "./QuoteSheet";
import { quoteKey } from "./ComparePanel";

import { fmt } from "@/utils/helpers";
import Toolbar from "./rateResultList/Toolbar";
import Stats from "./rateResultList/Stats";
import BrandFilter from "./rateResultList/BrandFilter";
import { carrierBrand } from "@/lib/carrierLogo";
import type { RateVariant } from "./rateVariants";
import { RATE_VARIANTS } from "./rateVariants";
import { brandServiceName } from "@/lib/branding/serviceName";
import { arenaVendorFamily, groupQuotesByCourier, type CourierGroup } from "@/lib/rates/courierGroups";

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function RateResultsList({
  variant = "international",
}: {
  /**
   * Which calculator this list renders for. Selects the variant preset
   * (logo, branding) applied to every card. Defaults to "international".
   */
  variant?: RateVariant;
}) {
  // -- Store reads -----------------------------------------------------------
  const v2 = useUiV2();
  const quotes = useAppStore((s) => s.quotes);
  const vendorErrors = useAppStore((s) => s.vendorErrors);

  // Vendor identity is masked from every customer-facing surface.
  const isArena = useIsArenaOrg();

  // Only Business Associates (and Arena staff) can turn a rate into a quote.
  const canGenerateQuote = useCanGenerateQuote();

  // Book straight from a card (docs/uiUxReview.md 7.11). Customers only: Arena
  // staff do not book for customers from the rates page. The seed is built from
  // the request that produced these results, so the booking form opens with
  // the same route and boxes.
  const rateRequest = useAppStore((s) => s.request);
  const booking = useStartBooking();
  const bookFor = (q: RateQuote) =>
    !isArena && rateRequest
      ? () =>
          booking.start(
            rateSeedFrom(rateRequest, q, variant === "domestic" ? "DOMESTIC" : "INTERNATIONAL"),
            quoteKey(q),
          )
      : undefined;

  const sortBy = useAppStore((s) => s.sortBy);
  const activeCarriers = useAppStore((s) => s.activeCarriers);
  const activeBrands = useAppStore((s) => s.activeBrands);
  const viewMode = useAppStore((s) => s.viewMode);

  const compareMode = useAppStore((s) => s.compareMode);
  const compareIds = useAppStore((s) => s.compareIds);

  const sheetOpen = useAppStore((s) => s.sheetOpen);
  const selectedQuote = useAppStore((s) => s.selectedQuote);

  // -- Store actions ---------------------------------------------------------

  const toggleCompareId = useAppStore((s) => s.toggleCompareId);
  const clearCompareIds = useAppStore((s) => s.clearCompareIds);
  const openSheet = useAppStore((s) => s.openSheet);
  const closeSheet = useAppStore((s) => s.closeSheet);

  // -- Derived data ----------------------------------------------------------

  // Unique carrier list for filter chips — stable reference as long as quotes
  // doesn't change (i.e. does NOT recompute on sort/filter)
  const carriers = useMemo(
    () => [
      ...new Map(
        quotes.map((q) => [q.vendorId, { id: q.vendorId, name: q.vendorName }]),
      ).values(),
    ],
    [quotes],
  );

  // ── MERGING, DOMESTIC ONLY ───────────────────────────────────────────────
  // A domestic lane returns fifteen-odd rows that are four or five couriers at
  // different weight slabs, so each courier is collapsed to its cheapest rate
  // with the rest behind a disclosure on the card. An international lane is a
  // list of genuinely different services and is left exactly as it was.
  const mergeByCourier = variant === "domestic";

  // Filtered and sorted result set
  const processed = useMemo(() => {
    let result = [...quotes];

    if (activeCarriers.length > 0) {
      result = result.filter((q) => activeCarriers.includes(q.vendorId));
    }

    // Big-4 brand filter (international, customer-facing). Independent of the
    // vendor filter above; both narrow the set when active.
    if (activeBrands.length > 0) {
      result = result.filter((q) =>
        activeBrands.includes(carrierBrand(q.productName)),
      );
    }

    result.sort((a, b) => {
      switch (sortBy) {
        case "price-asc":
          return a.totalWithTax - b.totalWithTax;
        case "price-desc":
          return b.totalWithTax - a.totalWithTax;
        case "tat-asc":
          return (a.tatDays || 9999) - (b.tatDays || 9999);
        case "tat-desc":
          return (b.tatDays || 0) - (a.tatDays || 0);
        default:
          return 0;
      }
    });

    return result;
  }, [quotes, activeCarriers, activeBrands, sortBy]);

  /**
   * One entry per rendered card.
   *
   * Not merging produces one group per quote, so the render path below is the
   * same shape either way and the international list keeps rendering exactly
   * the cards it always did.
   *
   * `processed` is already filtered and sorted, and grouping preserves that
   * order: groups come out in the order their FIRST member was seen, which for
   * the default "cheapest first" sort is the order of the representatives.
   * Within a group the representative is always the cheapest regardless of the
   * sort, because "cheapest of this courier" is what the collapsed card claims
   * to be.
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

    // The family is read from the name the VIEWER sees, so a group heading can
    // never print a sourcing vendor's brand. See lib/rates/courierFamily.ts.
    const { brandServiceNames } = RATE_VARIANTS[variant];
    return groupQuotesByCourier(processed, {
      displayName: (q) =>
        brandServiceNames && !isArena
          ? brandServiceName(q.productName)
          : q.productName,
      // Staff see each sourcing vendor's freight on its own card. See
      // arenaVendorFamily in lib/rates/courierGroups.ts.
      familyOverride: isArena ? arenaVendorFamily : undefined,
    });
  }, [processed, mergeByCourier, variant, isArena]);

  // Badge IDs are derived from the FULL quotes array — not the processed slice.
  // This ensures "Best price" and "Fastest" badges are stable even when the
  // user filters out the cheapest/fastest carrier from view.
  const cheapestId = useMemo<string | null>(() => {
    if (!quotes.length) return null;
    return quoteKey(
      quotes.reduce((a, b) => (a.totalWithTax < b.totalWithTax ? a : b)),
    );
  }, [quotes]);

  const fastestId = useMemo<string | null>(() => {
    const withTat = quotes.filter((q) => q.tatDays > 0);
    if (!withTat.length) return null;
    return quoteKey(withTat.reduce((a, b) => (a.tatDays < b.tatDays ? a : b)));
  }, [quotes]);

  // New look only: the one "Best value" card (lib/rates/bestValue.ts). Like
  // the badges above it is read off the full result set, so filtering never
  // moves it to another card.
  const bestValueId = useMemo<string | null>(() => {
    if (!v2) return null;
    const best = pickBestValue(quotes);
    return best ? quoteKey(best) : null;
  }, [quotes, v2]);

  // Under the default sort the Best value card leads the grid (7.2). Any
  // other sort the user picked is respected as is.
  const orderedGroups = useMemo(() => {
    if (!bestValueId || sortBy !== "price-asc") return groups;
    const i = groups.findIndex((g) => quoteKey(g.best) === bestValueId);
    if (i <= 0) return groups;
    return [groups[i], ...groups.slice(0, i), ...groups.slice(i + 1)];
  }, [groups, bestValueId, sortBy]);

  // Summary stat bar
  const stats = useMemo(() => {
    if (!quotes.length) return null;
    const cheapest = quotes.find((q) => quoteKey(q) === cheapestId);
    const fastest = quotes.find((q) => quoteKey(q) === fastestId);
    return {
      cheapest,
      fastest,
      count: quotes.length,
      filtered: processed.length,
    };
  }, [quotes, processed.length, cheapestId, fastestId]);

  // -- Handlers --------------------------------------------------------------

  const handleCardClick = (quote: RateQuote) => {
    if (compareMode) {
      toggleCompareId(quoteKey(quote));
    } else if (canGenerateQuote) {
      openSheet(quote);
    }
  };

  // -- Guard: nothing to render ----------------------------------------------
  if (!quotes.length && !vendorErrors.length) return null;

  return (
    <div className="space-y-4">
      {booking.dialog}
      {/* ── Vendor errors -─-*/}
      {vendorErrors.length > 0 && (
        <Alert variant="default" className="border-amber-300 bg-amber-50 v2:border-tone-warning/30 v2:bg-tone-warning/8">
          <AlertTriangle className="h-4 w-4 text-amber-600 v2:text-tone-warning" />
          <AlertTitle className="text-amber-800 v2:text-foreground">
            Some carriers could not be reached
          </AlertTitle>
          <AlertDescription className="text-amber-700 space-y-1 mt-1 v2:text-muted-foreground">
            {isArena ? (
              vendorErrors.map((err) => (
                <p key={err.vendorId} className="text-sm">
                  <span className="font-medium">{err.vendorName}</span>:{" "}
                  {err.message}
                </p>
              ))
            ) : (
              <p className="text-sm">
                A few carriers didn&apos;t return a rate this time. The options
                below are still complete and ready to book.
              </p>
            )}
          </AlertDescription>
        </Alert>
      )}

      {processed.length > 0 ||
      activeCarriers.length > 0 ||
      activeBrands.length > 0 ? (
        <>
          {v2 ? (
            // New look: one quiet row (what came back, then sort, view and
            // compare), with the carrier filter as plain chips under it.
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                {stats && <Stats stats={stats} />}
                <Toolbar carriers={carriers} />
              </div>
              {variant === "international" && <BrandFilter />}
            </div>
          ) : (
            <>
              {/* ── Stats bar -─-*/}
              {stats && (
               <Stats stats={stats} />
              )}

              {/* ── Carrier-brand filter (international only, shown to everyone) -─-*/}
              {variant === "international" && <BrandFilter />}

              {/* ── Toolbar -───-*/}
              <Toolbar carriers={carriers} />
            </>
          )}

          {/* Compare hint */}
          {compareMode && (
            <div className="flex items-center justify-between rounded-md border border-blue-100 bg-blue-50 px-3 py-2 text-xs text-blue-700 v2:h-10 v2:border-transparent v2:bg-primary-soft v2:py-0 v2:text-label v2:text-primary-soft-foreground">
              <span>
                Select up to 3 carriers to compare.{" "}
                {compareIds.length > 0 && (
                  <strong>{compareIds.length} selected.</strong>
                )}
              </span>
              {compareIds.length > 0 && (
                <button
                  onClick={clearCompareIds}
                  className="text-blue-500 underline underline-offset-2 hover:text-blue-700 dark:hover:text-blue-400"
                >
                  Clear selection
                </button>
              )}
            </div>
          )}

          {/* ── Cards grid / list ─────-*/}
          {processed.length === 0 ? (
            <p className="py-8 text-center text-sm text-subtle-foreground">
              No carriers match the active filters.
            </p>
          ) : (
            <div
              className={
                viewMode === "grid"
                  ? "grid gap-3 sm:grid-cols-2 v2:gap-4"
                  : "flex flex-col gap-3"
              }
            >
              {(v2 ? orderedGroups : groups).map((group, i) => {
                const quote = group.best;
                const id = quoteKey(quote);
                if (v2) {
                  return (
                    <RateResultCardV2
                      key={group.key}
                      quote={quote}
                      isCheapest={id === cheapestId}
                      isFastest={id === fastestId}
                      isBestValue={id === bestValueId}
                      compareMode={compareMode}
                      isCompareSelected={compareIds.includes(id)}
                      isCompareDisabled={compareIds.length >= 3 && !compareIds.includes(id)}
                      onClick={() => handleCardClick(quote)}
                      variant={variant}
                      canGenerateQuote={canGenerateQuote}
                      alternatives={group.alternatives}
                      courierLabel={group.label}
                      isAlternativeFastest={(q) => quoteKey(q) === fastestId}
                      alternativeId={quoteKey}
                      onBook={bookFor(quote)}
                      bookPending={booking.pendingKey === id}
                    />
                  );
                }
                return (
                  <RateResultCard
                    key={group.key}
                    quote={quote}
                    rank={i + 1}
                    isCheapest={id === cheapestId}
                    isFastest={id === fastestId}
                    compareMode={compareMode}
                    isCompareSelected={compareIds.includes(id)}
                    isCompareDisabled={
                      compareIds.length >= 3 && !compareIds.includes(id)
                    }
                    viewMode={viewMode}
                    onClick={() => handleCardClick(quote)}
                    variant={variant}
                    canGenerateQuote={canGenerateQuote}
                    alternatives={group.alternatives}
                    courierLabel={group.label}
                    // The fastest rate on the lane can be a collapsed slab. The
                    // disclosure says so rather than letting the badge vanish.
                    isAlternativeFastest={(q) => quoteKey(q) === fastestId}
                    alternativeId={quoteKey}
                    onBook={bookFor(quote)}
                    bookPending={booking.pendingKey === id}
                  />
                );
              })}
            </div>
          )}

          {/* ── Compare panel (fixed overlay) --─── */}
          {compareMode && compareIds.length >= 2 && (
            <>
              <ComparePanel />
              {/* Spacer so the fixed panel doesn't overlap the last card */}
              <div className="h-44" aria-hidden />
            </>
          )}
        </>
      ) : (
        vendorErrors.length === 0 && (
          <p className="py-8 text-center text-sm text-subtle-foreground">
            No quotes returned. Try adjusting the shipment details.
          </p>
        )
      )}

      {/* ── Quote sheet -───-*/}
      {selectedQuote && (
        <QuoteSheet
          open={sheetOpen}
          onOpenChange={(open) => {
            if (!open) closeSheet();
          }}
          quote={selectedQuote}
        />
      )}
    </div>
  );
}
