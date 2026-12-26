"use client";

/**
 * TRACK SHIPMENT VIEW
 * -----------------------------------------------------------------------------
 * The tracking screen itself. Rendered by both /track (tenant) and
 * /arena-dashboard/track (ops) — one component, because the two pages were
 * byte-identical copies and a fix to one silently left the other behind.
 *
 * The search box takes either number a customer might be holding: Arena's own
 * shipment number (ARN260130748291) or the carrier's AWB. What separates them
 * is decided server-side; this component only renders the answer.
 */

import { useEffect, useRef, useState, useTransition } from "react";
import {
  MapPin, Package, CheckCircle2, AlertCircle, Truck,
  ArrowRight, Loader2, RotateCcw, Box, Navigation,
  Search, Clock,
  Route,
} from "lucide-react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { trackShipmentAction } from "@/actions/tracking/tracking.actions";
import type {
  CanonicalTrackResult,
  TrackingEvent,
  TrackingEventType,
} from "@/lib/tracking-adapters/core/tracking.types";

import {
  META_FIELDS,
  StageTrack,
  TRACK_BUTTON_V2,
  TRACK_INPUT_V2,
  TRACK_PAGE,
  TRACK_SEARCH_PLACEHOLDER,
  TRACKING_FOOTER,
  TrackEmptyState,
  TrackHeader,
} from "./trackParts";
import { CopyIcon } from "@/components/booking/CopyButton";
import { TrackEmptyStateV2, TrackResultV2, TrackResultV2Skeleton } from "./TrackResultV2";

// ─── Event type configuration ─────────────────────────────────────────────────
// Color is used only in two places: (1) the status badge on the hero card,
// and (2) the dot for the latest event on the timeline. Everything else is
// neutral — Tailwind foreground/muted-foreground/border defaults only.

interface EventConfig {
  label:     string;
  icon:      React.ElementType;
  // Tailwind classes for the latest-event dot in the timeline
  dotClass:  string;
  // Tailwind classes for the status badge pill
  badgeClass: string;
}

const EVENT_CONFIG: Record<TrackingEventType, EventConfig> = {
  booked: {
    label:     "Booked",
    icon:      Box,
    dotClass:  "border-border bg-muted text-foreground",
    badgeClass:"bg-secondary text-secondary-foreground border-transparent",
  },
  picked_up: {
    label:     "Picked Up",
    icon:      Package,
    dotClass:  "border-blue-400 bg-blue-50 text-blue-600 dark:bg-blue-950/50 dark:text-blue-400",
    badgeClass:"bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/30 dark:text-blue-400 dark:border-blue-800",
  },
  in_transit: {
    label:     "In Transit",
    icon:      Truck,
    dotClass:  "border-sky-400 bg-sky-50 text-sky-600 dark:bg-sky-950/50 dark:text-sky-400",
    badgeClass:"bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/30 dark:text-sky-400 dark:border-sky-800",
  },
  out_for_delivery: {
    label:     "Out for Delivery",
    icon:      Navigation,
    dotClass:  "border-violet-400 bg-violet-50 text-violet-600 dark:bg-violet-950/50 dark:text-violet-400",
    badgeClass:"bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/30 dark:text-violet-400 dark:border-violet-800",
  },
  delivered: {
    label:     "Delivered",
    icon:      CheckCircle2,
    dotClass:  "border-emerald-400 bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400",
    badgeClass:"bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-400 dark:border-emerald-800",
  },
  attempted: {
    label:     "Delivery Attempted",
    icon:      AlertCircle,
    dotClass:  "border-amber-400 bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-400",
    badgeClass:"bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/30 dark:text-amber-400 dark:border-amber-800",
  },
  exception: {
    label:     "Exception",
    icon:      AlertCircle,
    dotClass:  "border-red-400 bg-red-50 text-red-600 dark:bg-red-950/50 dark:text-red-400",
    badgeClass:"bg-red-50 text-red-700 border-red-200 dark:bg-red-950/30 dark:text-red-400 dark:border-red-800",
  },
  returned: {
    label:     "Returned",
    icon:      RotateCcw,
    dotClass:  "border-red-400 bg-red-50 text-red-600 dark:bg-red-950/50 dark:text-red-400",
    badgeClass:"bg-red-50 text-red-700 border-red-200 dark:bg-red-950/30 dark:text-red-400 dark:border-red-800",
  },
  unknown: {
    label:     "Update",
    icon:      Clock,
    dotClass:  "border-border bg-background text-muted-foreground",
    badgeClass:"bg-secondary text-secondary-foreground border-transparent",
  },
};

// ─── Progress stages ──────────────────────────────────────────────────────────
// Five canonical stages for an international air shipment.
// Exceptions / returns don't map cleanly here — the tracker shows progress
// up to the last known normal stage, with the alert badge doing the rest.

const STAGE_INDEX: Partial<Record<TrackingEventType, number>> = {
  booked: 0, picked_up: 1, in_transit: 2, out_for_delivery: 3, delivered: 4,
};

function getReachedStageIndex(events: CanonicalTrackResult["events"]): number {
  let max = -1;
  for (const e of events) {
    const idx = STAGE_INDEX[e.eventType];
    if (idx !== undefined && idx > max) max = idx;
  }
  return max;
}

// ─── Formatters ───────────────────────────────────────────────────────────────

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-IN", {
    day: "numeric", month: "short", year: "numeric",
  });
}

function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString("en-IN", {
    hour: "2-digit", minute: "2-digit",
  });
}

function formatGroupLabel(iso: string): string {
  const d = new Date(iso);
  const today     = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);

  if (d.toDateString() === today.toDateString())     return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString("en-IN", {
    weekday: "long", day: "numeric", month: "long", year: "numeric",
  });
}

// ─── ProgressTracker ─────────────────────────────────────────────────────────

function ProgressTracker({ result }: { result: CanonicalTrackResult }) {
  const latestType = result.latestEvent?.eventType;
  const isAlert    = !!latestType && ["exception", "returned", "attempted"].includes(latestType);
  return <StageTrack reachedIdx={getReachedStageIndex(result.events)} isAlert={isAlert} />;
}

// ─── StatusBadge ─────────────────────────────────────────────────────────────

function StatusBadge({ eventType }: { eventType: TrackingEventType }) {
  const { icon: Icon, label, badgeClass } = EVENT_CONFIG[eventType];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold border whitespace-nowrap",
        badgeClass,
      )}
    >
      <Icon className="h-3 w-3" />
      {label}
    </span>
  );
}

// ─── ShipmentHeroCard ────────────────────────────────────────────────────────

function ShipmentHeroCard({ result }: { result: CanonicalTrackResult }) {
  const { shipmentInfo, latestEvent } = result;

  // Legs are only present when the search resolved to one of our bookings.
  // The internal leg is Arena's own record, already obvious from the timeline,
  // so it is not listed as though it were a carrier.
  const carrierLegs = (result.legs ?? []).filter((l) => l.kind !== "internal");

  const metaItems = [
    shipmentInfo.weight !== undefined && {
      ...META_FIELDS.weight,
      value: `${shipmentInfo.weight} kg`,
    },
    shipmentInfo.numberOfPieces !== undefined && {
      ...META_FIELDS.pieces,
      value: String(shipmentInfo.numberOfPieces),
    },
    shipmentInfo.shipDate && {
      ...META_FIELDS.shipped,
      value: formatDate(shipmentInfo.shipDate),
    },
    shipmentInfo.destination && {
      ...META_FIELDS.destination,
      value: shipmentInfo.destination,
    },
  ].filter(Boolean) as { icon: React.ElementType; label: string; value: string }[];

  return (
    <Card>
      <CardHeader className="pb-5">
        {/* Headline number + badge row */}
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="min-w-0 space-y-1">
            <p className="text-xs font-medium text-muted-foreground">
              {/* Before a waybill exists the headline IS our number, and
                  calling it an airway bill would be wrong. */}
              {shipmentInfo.reference === shipmentInfo.awb
                ? "Shipment Number"
                : "Airway Bill"}
            </p>
            <p className="flex items-center gap-1 text-2xl font-bold font-mono tracking-wider">
              {shipmentInfo.awb}
              <CopyIcon value={shipmentInfo.awb} label="Tracking number" />
            </p>
            <p className="text-sm text-muted-foreground">
              {shipmentInfo.service ?? "—"}
            </p>
          </div>
          {latestEvent && (
            <StatusBadge eventType={latestEvent.eventType} />
          )}
        </div>

        {/* Our own reference and the route, when the search resolved to a
            booking of ours. A bare carrier AWB has neither. */}
        {(shipmentInfo.reference || shipmentInfo.route) && (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 pt-3">
            {shipmentInfo.reference && shipmentInfo.reference !== shipmentInfo.awb && (
              <div className="flex items-center gap-1.5 min-w-0">
                <Package className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                <p className="text-xs text-muted-foreground">Shipment</p>
                <p className="text-xs font-semibold font-mono truncate">
                  {shipmentInfo.reference}
                </p>
              </div>
            )}
            {shipmentInfo.route && (
              <div className="flex items-center gap-1.5 min-w-0">
                <Route className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                <p className="text-xs font-medium truncate">{shipmentInfo.route}</p>
              </div>
            )}
          </div>
        )}
      </CardHeader>

      <CardContent className="space-y-6 pt-0">
        {/* 5-stage progress indicator */}
        <ProgressTracker result={result} />

        {/* Metadata grid */}
        {metaItems.length > 0 && (
          <>
            <Separator />
            <div className={cn(
              "grid gap-4",
              metaItems.length <= 2 ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-4",
            )}>
              {metaItems.map(({ icon: Icon, label, value }) => (
                <div key={label} className="space-y-0.5">
                  <p className="text-xs text-muted-foreground flex items-center gap-1">
                    <Icon className="h-3 w-3" />
                    {label}
                  </p>
                  <p className="text-sm font-semibold">{value}</p>
                </div>
              ))}
            </div>
          </>
        )}

        {/* Legs. An international booking with door pickup moves on two
            waybills, and a customer holding the pickup label needs to see that
            it belongs to the same journey. */}
        {carrierLegs.length > 0 && (
          <>
            <Separator />
            <div className="space-y-2.5">
              {carrierLegs.map((leg) => (
                <div
                  key={`${leg.kind}-${leg.awb}`}
                  className="flex items-baseline justify-between gap-3 flex-wrap"
                >
                  <div className="flex items-baseline gap-2 min-w-0">
                    <p className="text-xs font-semibold whitespace-nowrap">
                      {leg.label}
                    </p>
                    {leg.carrier && (
                      <p className="text-xs text-muted-foreground truncate">
                        {leg.carrier}
                      </p>
                    )}
                  </div>
                  <div className="flex items-baseline gap-2 min-w-0">
                    <p className="text-xs font-mono truncate">{leg.awb}</p>
                    {/* A leg that failed its lookup says so, rather than
                        silently contributing nothing to the timeline. */}
                    {leg.eventCount === 0 && (
                      <span className="text-xs text-muted-foreground whitespace-nowrap">
                        {leg.error ? "no updates" : "awaiting scan"}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        {/* Latest update — the most prominent read for ops/customer */}
        {latestEvent && (
          <>
            <Separator />
            <div className="rounded-lg border bg-muted/30 px-4 py-3.5 space-y-2">
              <p className="text-xs font-medium text-muted-foreground">
                Latest Update
              </p>
              <p className="text-base font-semibold leading-snug">
                {latestEvent.status}
              </p>
              {latestEvent.location && (
                <div className="flex items-center gap-1.5">
                  <MapPin className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                  <p className="text-sm">{latestEvent.location}</p>
                </div>
              )}
              <p className="text-xs text-muted-foreground">
                {formatDate(latestEvent.timestamp)} · {formatTime(latestEvent.timestamp)}
              </p>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

// ─── EventRow ─────────────────────────────────────────────────────────────────
// Typography contract:
//   status      → font-semibold text-sm (what happened — primary)
//   location    → text-sm (where — important secondary)
//   description → text-xs text-muted-foreground (supplementary detail)
//   timestamp   → text-xs text-muted-foreground (genuinely secondary — knowing
//                 it's 09:42 is less urgent than WHERE and WHAT)

interface EventRowProps {
  event:    TrackingEvent;
  isLatest: boolean; // globally the newest event — gets colored dot
  isLast:   boolean; // globally oldest event — no connector below
  showLeg:  boolean; // more than one leg in the timeline — tag each event
}

function EventRow({ event, isLatest, isLast, showLeg }: EventRowProps) {
  const { icon: EventIcon, dotClass } = EVENT_CONFIG[event.eventType];

  const showDescription =
    event.description &&
    event.description !== event.status &&
    event.description !== event.location;

  return (
    <div className="flex gap-3">
      {/* Spine */}
      <div className="flex flex-col items-center shrink-0 pt-0.5">
        <div
          className={cn(
            "h-7 w-7 rounded-full flex items-center justify-center border-2 shrink-0 transition-colors",
            isLatest
              ? dotClass
              : "border-border bg-background text-muted-foreground",
          )}
        >
          <EventIcon className="h-3.5 w-3.5" />
        </div>
        {!isLast && (
          <div className="w-px flex-1 bg-border mt-1" style={{ minHeight: 20 }} />
        )}
      </div>

      {/* Content */}
      <div className={cn("flex-1 min-w-0", isLast ? "pb-0" : "pb-5")}>
        {/* Status — primary */}
        <div className="flex items-baseline gap-2 flex-wrap">
          <p className={cn(
            "text-sm font-semibold leading-snug",
            isLatest && "text-base",
          )}>
            {event.status}
          </p>
          {/* Which leg this came from. Only shown when the timeline actually
              mixes legs, so a single-carrier shipment gains no clutter. */}
          {showLeg && event.legLabel && (
            <span className="text-[10px] v2:text-xs font-medium text-muted-foreground border rounded px-1.5 py-0.5 whitespace-nowrap">
              {event.legLabel}
            </span>
          )}
        </div>

        {/* Location — secondary but concrete */}
        {event.location && (
          <div className="flex items-center gap-1 mt-1">
            <MapPin className="h-3 w-3 text-muted-foreground shrink-0" />
            <p className="text-sm">{event.location}</p>
          </div>
        )}

        {/* Description — genuinely supplementary */}
        {showDescription && (
          <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
            {event.description}
          </p>
        )}

        {/* Timestamp — small, at the bottom */}
        <p className="text-xs text-muted-foreground mt-1.5">
          {formatTime(event.timestamp)}
        </p>
      </div>
    </div>
  );
}

// ─── TrackingTimeline ────────────────────────────────────────────────────────
// Events arrive newest-first. Groups are rendered top-to-bottom (most recent
// date at the top). Within each group, events are also newest-first. Only
// the globally-first event (index 0) gets the colored dot.

interface GroupedEvent extends TrackingEvent {
  globalIdx: number;
}

interface EventGroup {
  dateKey: string;
  label:   string;
  events:  GroupedEvent[];
}

function TrackingTimeline({
  events,
}: {
  events:     CanonicalTrackResult["events"];
}) {
  // Tag events by leg only when there is more than one to tell apart.
  const showLeg = new Set(events.map((e) => e.legLabel).filter(Boolean)).size > 1;

  if (events.length === 0) {
    return (
      <div className="flex flex-col items-center py-10 text-center">
        <Package className="h-7 w-7 text-muted-foreground/40 mb-2" />
        <p className="text-sm text-muted-foreground">No events yet.</p>
      </div>
    );
  }

  // Build date groups
  const groups: EventGroup[] = [];
  events.forEach((event, idx) => {
    const dateKey = new Date(event.timestamp).toDateString();
    const last    = groups[groups.length - 1];
    if (last && last.dateKey === dateKey) {
      last.events.push({ ...event, globalIdx: idx });
    } else {
      groups.push({
        dateKey,
        label:  formatGroupLabel(event.timestamp),
        events: [{ ...event, globalIdx: idx }],
      });
    }
  });

  const total = events.length;

  return (
    <div className="space-y-6">
      {groups.map((group) => (
        <div key={group.dateKey}>
          {/* Date divider */}
          <div className="flex items-center gap-3 mb-5">
            <div className="h-px flex-1 bg-border" />
            <p className="text-xs font-semibold text-muted-foreground whitespace-nowrap">
              {group.label}
            </p>
            <div className="h-px flex-1 bg-border" />
          </div>

          {/* Events in group */}
          {group.events.map((event) => (
            <EventRow
              key={`${event.timestamp}-${event.globalIdx}`}
              event={event}
              isLatest={event.globalIdx === 0}
              isLast={event.globalIdx === total - 1}
              showLeg={showLeg}
            />
          ))}
        </div>
      ))}

      {/* Footer attribution */}
      <p className="text-xs text-muted-foreground text-center pt-1">
        {TRACKING_FOOTER}
      </p>
    </div>
  );
}

// ─── Result skeleton ──────────────────────────────────────────────────────────
// Shown while a lookup runs. A copy of the hero card and timeline: every fixed
// label (stage names, metadata labels, "Latest Update", "Tracking History",
// the footer) renders for real, the stages draw as not yet reached, and only
// what the lookup returns is a skeleton, sized to the line it stands in for.

function ResultSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading tracking data">
      <Card>
        <CardHeader className="pb-5">
          <div className="flex items-start justify-between gap-4 flex-wrap">
            <div className="min-w-0 space-y-1">
              {/* "Shipment Number" or "Airway Bill" depends on the answer. */}
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-8 w-52" />
              <Skeleton className="h-5 w-32" />
            </div>
            <Skeleton className="h-6.5 w-24" />
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 pt-3">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-4 w-32" />
          </div>
        </CardHeader>

        <CardContent className="space-y-6 pt-0">
          <StageTrack reachedIdx={-1} />

          <Separator />
          <div className="grid gap-4 grid-cols-2 sm:grid-cols-4">
            {Object.values(META_FIELDS).map(({ icon: Icon, label }) => (
              <div key={label} className="space-y-0.5">
                <p className="text-xs text-muted-foreground flex items-center gap-1">
                  <Icon className="h-3 w-3" />
                  {label}
                </p>
                <Skeleton className="h-5 w-16" />
              </div>
            ))}
          </div>

          <Separator />
          <div className="rounded-lg border bg-muted/30 px-4 py-3.5 space-y-2">
            <p className="text-xs font-medium text-muted-foreground">Latest Update</p>
            <Skeleton className="h-5.5 w-56" />
            <div className="flex items-center gap-1.5">
              <MapPin className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
              <Skeleton className="h-5 w-36" />
            </div>
            <Skeleton className="h-4 w-28" />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-0 pt-5 px-6">
          <div className="flex items-center justify-between">
            <p className="text-sm font-semibold">Tracking History</p>
            <Skeleton className="h-4 w-14" />
          </div>
        </CardHeader>
        <CardContent className="pt-5 px-6 pb-6">
          <div className="space-y-6">
            <div>
              <div className="flex items-center gap-3 mb-5">
                <div className="h-px flex-1 bg-border" />
                <Skeleton className="h-4 w-40" />
                <div className="h-px flex-1 bg-border" />
              </div>
              {[0, 1, 2].map((i) => {
                const isLast = i === 2;
                return (
                  <div key={i} className="flex gap-3">
                    <div className="flex flex-col items-center shrink-0 pt-0.5">
                      <div className="h-7 w-7 rounded-full border-2 border-border bg-background shrink-0" />
                      {!isLast && (
                        <div className="w-px flex-1 bg-border mt-1" style={{ minHeight: 20 }} />
                      )}
                    </div>
                    <div className={cn("flex-1 min-w-0 space-y-1", isLast ? "pb-0" : "pb-5")}>
                      <Skeleton className={cn("h-5", i === 0 ? "w-56" : "w-44")} />
                      <Skeleton className="h-5 w-32" />
                      <Skeleton className="mt-1.5 h-4 w-12" />
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="text-xs text-muted-foreground text-center pt-1">
              {TRACKING_FOOTER}
            </p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

// ─── TrackShipmentView ───────────────────────────────────────────────────────

export function TrackShipmentView({ initialQuery = "" }: { initialQuery?: string } = {}) {
  const [awb, setAwb]           = useState(initialQuery);
  const [result, setResult]     = useState<CanonicalTrackResult | null>(null);
  const [error, setError]       = useState<string | null>(null);
  const [isPending, start]      = useTransition();

  function handleTrack() {
    const trimmed = awb.trim();
    if (!trimmed) return;
    setError(null);

    start(async () => {
      const res = await trackShipmentAction({ awb: trimmed });

      if (!res.success || !res.data?.result) {
        setResult(null);
        setError(
          res.validationError ??
          res.data?.error?.message ??
          "No tracking information found for this number.",
        );
        return;
      }

      setResult(res.data.result);
    });
  }

  // Opened with ?q= (the shipment page's Track button): search once on
  // arrival. The ref keeps React's dev double-mount from asking twice.
  const autoRan = useRef(false);
  useEffect(() => {
    if (!initialQuery || autoRan.current) return;
    autoRan.current = true;
    handleTrack();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handleReset() {
    setAwb("");
    setResult(null);
    setError(null);
  }

  const hasResult = !isPending && !!result;
  const hasError  = !isPending && !!error;
  const isEmpty   = !result && !error && !isPending;

  return (
    <div className={TRACK_PAGE}>

      {/* ── Page header ──────────────────────────────────────────────── */}
      <TrackHeader />

      {/* ── Search bar ───────────────────────────────────────────────── */}
      <div className="flex gap-2 mb-6">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
          <Input
            value={awb}
            onChange={(e) => setAwb(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleTrack()}
            placeholder={TRACK_SEARCH_PLACEHOLDER}
            className={cn("pl-9 font-mono", TRACK_INPUT_V2)}
            disabled={isPending}
            aria-label="Shipment number or AWB"
          />
        </div>
        <Button
          onClick={handleTrack}
          disabled={isPending || !awb.trim()}
          className={cn("shrink-0", TRACK_BUTTON_V2)}
        >
          {isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <>
              Track
              <ArrowRight className="ml-1.5 h-4 w-4" />
            </>
          )}
        </Button>
        {(result || error) && !isPending && (
          <Button
            variant="ghost"
            size="icon"
            onClick={handleReset}
            aria-label="Clear search"
            className="v2:size-11"
          >
            <RotateCcw className="h-4 w-4" />
          </Button>
        )}
      </div>

      {/* ── Loading ──────────────────────────────────────────────────── */}
      {isPending && (
        <>
          <div className="v2:hidden"><ResultSkeleton /></div>
          <div className="hidden v2:block"><TrackResultV2Skeleton /></div>
        </>
      )}

      {/* ── Error ────────────────────────────────────────────────────── */}
      {hasError && (
        <div
          role="alert"
          className="hidden rounded-xl bg-tone-danger/5 p-5 ring-1 ring-tone-danger/25 v2:block"
        >
          <p className="text-heading text-tone-danger-foreground">We could not find that shipment</p>
          <p className="mt-1 text-body text-muted-foreground">{error}</p>
          <p className="mt-2 text-meta text-muted-foreground">
            Check the number for typos. A new airway bill can take a few hours to show its first scan.
          </p>
        </div>
      )}
      {hasError && (
        <Card className="border-destructive/40 v2:hidden">
          <CardContent className="pt-5 pb-5">
            <div className="flex items-start gap-3">
              <AlertCircle className="h-4 w-4 text-destructive mt-0.5 shrink-0" />
              <div>
                <p className="text-sm font-semibold text-destructive">
                  Tracking failed
                </p>
                <p className="text-sm text-muted-foreground mt-0.5">{error}</p>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* ── Empty state ───────────────────────────────────────────────── */}
      {isEmpty && (
        <>
          <div className="v2:hidden"><TrackEmptyState /></div>
          <div className="hidden v2:block"><TrackEmptyStateV2 /></div>
        </>
      )}

      {/* ── Result ───────────────────────────────────────────────────── */}
      {hasResult && (
        <div className="hidden v2:block">
          <TrackResultV2 result={result} />
        </div>
      )}
      {hasResult && (
        <div className="space-y-4 v2:hidden">
          {/* Hero card: AWB, status badge, 5-stage progress, metadata, latest update */}
          <ShipmentHeroCard result={result} />

          {/* Timeline card */}
          <Card>
            <CardHeader className="pb-0 pt-5 px-6">
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold">Tracking History</p>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {result.events.length} event{result.events.length !== 1 ? "s" : ""}
                </span>
              </div>
            </CardHeader>
            <CardContent className="pt-5 px-6 pb-6">
              <TrackingTimeline
                events={result.events}
              />
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}