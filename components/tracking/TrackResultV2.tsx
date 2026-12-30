/**
 * components/tracking/TrackResultV2.tsx
 *
 * The tracking answer in the new look (docs/uiUxReview.md 7.6). Only rendered
 * under `theme-v2`; TrackShipmentView keeps the current cards beside it and
 * CSS picks one, so nothing here runs a hook.
 *
 * Reading order, top to bottom: where the shipment is now as one sentence,
 * how far along the journey that is, the facts about the parcel, then the full
 * history grouped by day with only the newest event highlighted.
 *
 * Every date and time is pinned to India time. The relative "2h ago" is safe
 * on the client because a result only exists after the user searches, so it
 * is never part of the server render.
 */

import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";
import { CopyIcon } from "@/components/booking/CopyButton";
import { TONE_DOT, type Tone } from "@/lib/ui/tone";
import { timeAgo } from "@/lib/ui/relativeTime";
import type {
  CanonicalTrackResult,
  TrackingEvent,
  TrackingEventType,
} from "@/lib/tracking-adapters/core/tracking.types";

import { TRACKING_FOOTER } from "./trackParts";

// ─── Event tones ──────────────────────────────────────────────────────────────

const EVENT_V2: Record<TrackingEventType, { tone: Tone; label: string }> = {
  booked:           { tone: "neutral", label: "Booked" },
  picked_up:        { tone: "info",    label: "Picked up" },
  in_transit:       { tone: "info",    label: "In transit" },
  out_for_delivery: { tone: "info",    label: "Out for delivery" },
  delivered:        { tone: "success", label: "Delivered" },
  attempted:        { tone: "warning", label: "Delivery attempted" },
  exception:        { tone: "danger",  label: "Exception" },
  returned:         { tone: "danger",  label: "Returned" },
  unknown:          { tone: "neutral", label: "Update" },
};

const STAGE_INDEX: Partial<Record<TrackingEventType, number>> = {
  booked: 0, picked_up: 1, in_transit: 2, out_for_delivery: 3, delivered: 4,
};

const STAGE_LABELS = ["Booked", "Picked up", "In transit", "Out for delivery", "Delivered"] as const;

function reachedStage(events: readonly TrackingEvent[]): number {
  let max = -1;
  for (const e of events) {
    const idx = STAGE_INDEX[e.eventType];
    if (idx !== undefined && idx > max) max = idx;
  }
  return max;
}

// ─── IST formatters ───────────────────────────────────────────────────────────

const TZ = "Asia/Kolkata";
const dayKeyFmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const dayLabelFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, weekday: "short", day: "numeric", month: "short" });
const yearFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, year: "numeric" });
const timeFmt = new Intl.DateTimeFormat("en-IN", { timeZone: TZ, hour: "numeric", minute: "2-digit", hour12: true });
const dateFmt = new Intl.DateTimeFormat("en-IN", { timeZone: TZ, day: "numeric", month: "short", year: "numeric" });

function dayKey(iso: string) {
  return dayKeyFmt.format(new Date(iso));
}

function dayLabel(iso: string, now = new Date()) {
  const key = dayKey(iso);
  if (key === dayKeyFmt.format(now)) return "Today";
  if (key === dayKeyFmt.format(new Date(now.getTime() - 86_400_000))) return "Yesterday";
  // "Tue 22 Dec", with the year only when it is not this year.
  const d = new Date(iso);
  const label = dayLabelFmt.format(d).replace(",", "");
  return yearFmt.format(d) === yearFmt.format(now) ? label : `${label} ${yearFmt.format(d)}`;
}

const time = (iso: string) => timeFmt.format(new Date(iso));
const date = (iso: string) => dateFmt.format(new Date(iso));

// ─── Stage bar ────────────────────────────────────────────────────────────────

/** Five segments with their names under them. -1 draws none reached. */
export function StageBarV2({ reached, alert = false }: { reached: number; alert?: boolean }) {
  return (
    <ol className="grid grid-cols-5 gap-1.5" aria-label="Journey">
      {STAGE_LABELS.map((label, i) => {
        const done = i <= reached;
        const current = i === reached;
        return (
          <li key={label} aria-current={current ? "step" : undefined}>
            <span
              aria-hidden
              className="block h-1.5 overflow-hidden rounded-full bg-border"
            >
              {/* Fills from the left when a stage is reached while on screen
                  (the sign-in preview). A finished result draws it filled. */}
              <span
                className={cn(
                  "block h-full origin-left rounded-full transition-[scale] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
                  alert ? "bg-tone-warning" : "bg-primary",
                  !done && "scale-x-0",
                )}
              />
            </span>
            <span
              className={cn(
                "mt-2 block truncate text-meta transition-colors duration-700",
                current ? "font-medium text-foreground" : done ? "text-muted-foreground" : "text-subtle-foreground",
              )}
            >
              {label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

// ─── Hero ─────────────────────────────────────────────────────────────────────

/** `wide` takes two columns and wraps, for a route like "Gurgaon, Haryana → Lucknow, Uttar Pradesh". */
function Fact({ label, children, mono, wide }: { label: string; children: React.ReactNode; mono?: boolean; wide?: boolean }) {
  return (
    <div className={cn("min-w-0", wide && "col-span-2")}>
      <dt className="text-meta text-muted-foreground">{label}</dt>
      <dd className={cn("mt-0.5 text-body text-foreground", wide ? "text-pretty" : "truncate", mono && "font-mono")}>{children}</dd>
    </div>
  );
}

function TrackHeroV2({ result }: { result: CanonicalTrackResult }) {
  const { shipmentInfo: info, latestEvent: latest } = result;
  const ev = latest ? EVENT_V2[latest.eventType] : null;
  const alert = !!latest && ["exception", "returned", "attempted"].includes(latest.eventType);
  const isOwnNumber = info.reference === info.awb;
  const carrierLegs = (result.legs ?? []).filter((l) => l.kind !== "internal");

  const facts = [
    info.reference && !isOwnNumber && { label: "Shipment", value: info.reference, mono: true },
    info.route && { label: "Route", value: info.route, wide: true },
    info.destination && { label: "Destination", value: info.destination },
    info.shipDate && { label: "Shipped", value: date(info.shipDate) },
    info.weight !== undefined && { label: "Weight", value: `${info.weight} kg` },
    info.numberOfPieces !== undefined && {
      label: "Pieces",
      value: String(info.numberOfPieces),
    },
  ].filter(Boolean) as { label: string; value: string; mono?: boolean; wide?: boolean }[];

  return (
    <section
      aria-label="Current status"
      className="space-y-6 rounded-xl bg-card p-6 shadow-raised ring-1 ring-border"
    >
      <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4">
        <div className="min-w-0 max-w-lg">
          {/* The stage name only when the carrier's own wording says something
              else, so an internal "Booked" event does not read "Booked, Booked". */}
          <p className="flex h-5 items-center gap-2 text-meta text-muted-foreground">
            {ev && latest && latest.status.trim().toLowerCase() !== ev.label.toLowerCase() && (
              <>
                <span className="text-label text-foreground">{ev.label}</span>
                <span aria-hidden>·</span>
              </>
            )}
            {latest ? (
              <span title={`${date(latest.timestamp)}, ${time(latest.timestamp)}`}>Updated {timeAgo(latest.timestamp)}</span>
            ) : (
              <span>No updates yet</span>
            )}
          </p>
          <p className="mt-1.5 flex items-center gap-2.5 text-lead text-foreground">
            <span aria-hidden className={cn("size-2.5 shrink-0 rounded-full", TONE_DOT[ev?.tone ?? "neutral"])} />
            {latest ? latest.status : "Waiting for the first scan"}
          </p>
          <p className="mt-1 text-body text-muted-foreground">
            {latest
              ? [latest.location, `${date(latest.timestamp)}, ${time(latest.timestamp)}`].filter(Boolean).join(" · ")
              : "Updates appear here once the carrier scans the parcel."}
          </p>
        </div>

        <div className="shrink-0 text-right">
          {/* Before a waybill exists the headline is our own number, and
              calling it an airway bill would be wrong. */}
          <p className="text-meta text-muted-foreground">{isOwnNumber ? "Shipment number" : "Airway bill"}</p>
          <p className="mt-0.5 flex items-center justify-end gap-0.5 font-mono text-base font-semibold tracking-tight text-foreground">
            {info.awb}
            <CopyIcon value={info.awb} label={isOwnNumber ? "Shipment number" : "Airway bill"} className="-mr-1.5" />
          </p>
          {info.service && <p className="mt-0.5 text-meta text-muted-foreground">{info.service}</p>}
        </div>
      </div>

      <StageBarV2 reached={reachedStage(result.events)} alert={alert} />

      {facts.length > 0 && (
        <dl className="grid grid-cols-2 gap-x-6 gap-y-4 border-t border-border pt-5 sm:grid-cols-3">
          {facts.map((f) => (
            <Fact key={f.label} label={f.label} mono={f.mono} wide={f.wide}>
              {f.mono ? (
                <span className="inline-flex items-center gap-0.5">
                  {f.value}
                  <CopyIcon value={f.value} label={f.label === "Shipment" ? "Shipment number" : f.label} className="-my-1" />
                </span>
              ) : (
                f.value
              )}
            </Fact>
          ))}
        </dl>
      )}

      {/* An international booking with door pickup moves on two waybills; a
          customer holding the pickup label needs to see it is one journey. */}
      {carrierLegs.length > 0 && (
        <ul className="space-y-2 border-t border-border pt-5">
          {carrierLegs.map((leg) => (
            <li key={`${leg.kind}-${leg.awb}`} className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate text-label text-foreground">
                {leg.label}
                {leg.carrier && <span className="ml-2 font-normal text-muted-foreground">{leg.carrier}</span>}
              </span>
              <span className="flex shrink-0 items-baseline gap-2">
                {leg.eventCount === 0 && (
                  <span className="text-meta text-muted-foreground">{leg.error ? "No updates" : "Awaiting scan"}</span>
                )}
                <span className="font-mono text-label text-foreground">{leg.awb}</span>
                {leg.awb && <CopyIcon value={leg.awb} label="Airway bill" className="-my-1 self-center" />}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ─── Timeline ─────────────────────────────────────────────────────────────────

/** Time column, spine column, content. The spine line sits on the dots' centre. */
const ROW = "grid grid-cols-[4.5rem_0.75rem_minmax(0,1fr)] gap-x-3";
const SPINE_LEFT = "left-[5.625rem]"; // 4.5rem + 0.75rem gap + half of 0.75rem

function TimelineV2({ events }: { events: readonly TrackingEvent[] }) {
  const showLeg = new Set(events.map((e) => e.legLabel).filter(Boolean)).size > 1;

  const groups: { key: string; label: string; items: { e: TrackingEvent; i: number }[] }[] = [];
  events.forEach((e, i) => {
    const key = dayKey(e.timestamp);
    const last = groups[groups.length - 1];
    if (last?.key === key) last.items.push({ e, i });
    else groups.push({ key, label: dayLabel(e.timestamp), items: [{ e, i }] });
  });

  return (
    <section aria-label="Tracking history" className="rounded-xl bg-card shadow-raised ring-1 ring-border">
      <header className="flex h-14 items-center justify-between border-b border-border px-6">
        <h2 className="text-heading text-foreground">Tracking history</h2>
        <span className="text-meta tabular-nums text-muted-foreground">
          {events.length} update{events.length === 1 ? "" : "s"}
        </span>
      </header>

      {events.length === 0 ? (
        <p className="px-6 py-10 text-center text-body text-muted-foreground">No updates yet.</p>
      ) : (
        <div className="space-y-6 px-6 py-5">
          {groups.map((g) => (
            <div key={g.key}>
              <p className="mb-3 text-meta font-medium text-muted-foreground">{g.label}</p>
              <ol className="relative">
                {g.items.length > 1 && (
                  <span aria-hidden className={cn("absolute top-2 bottom-6 w-px -translate-x-1/2 bg-border", SPINE_LEFT)} />
                )}
                {g.items.map(({ e, i }, j) => {
                  const latest = i === 0;
                  const showDesc = e.description && e.description !== e.status && e.description !== e.location;
                  return (
                    <li key={`${e.timestamp}-${i}`} className={cn(ROW, j < g.items.length - 1 && "pb-5")}>
                      <span className="pt-px text-right text-meta tabular-nums text-muted-foreground">
                        {time(e.timestamp)}
                      </span>
                      <span className="relative flex justify-center pt-1">
                        <span
                          aria-hidden
                          className={cn(
                            "size-2.5 rounded-full",
                            latest
                              ? cn(TONE_DOT[EVENT_V2[e.eventType].tone === "neutral" ? "info" : EVENT_V2[e.eventType].tone], "ring-4 ring-primary/15")
                              : "border-2 border-border bg-card",
                          )}
                        />
                      </span>
                      <div className="min-w-0">
                        <p className={cn(latest ? "text-heading text-foreground" : "text-body text-foreground/80")}>
                          {e.status}
                          {showLeg && e.legLabel && (
                            <span className="ml-2 rounded border border-border px-1.5 align-middle text-meta font-normal text-muted-foreground">
                              {e.legLabel}
                            </span>
                          )}
                        </p>
                        {e.location && <p className="mt-0.5 text-meta text-muted-foreground">{e.location}</p>}
                        {showDesc && <p className="mt-0.5 text-meta text-subtle-foreground">{e.description}</p>}
                      </div>
                    </li>
                  );
                })}
              </ol>
            </div>
          ))}
          <p className="pt-1 text-center text-meta text-subtle-foreground">{TRACKING_FOOTER}</p>
        </div>
      )}
    </section>
  );
}

// ─── Public pieces ────────────────────────────────────────────────────────────

export function TrackResultV2({ result }: { result: CanonicalTrackResult }) {
  return (
    <div className="space-y-4">
      <TrackHeroV2 result={result} />
      <TimelineV2 events={result.events} />
    </div>
  );
}

/** Same frame as TrackResultV2; the stage names are fixed, so they render for real. */
export function TrackResultV2Skeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading tracking data">
      <section className="space-y-6 rounded-xl bg-card p-6 shadow-raised ring-1 ring-border">
        <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4">
          <div className="min-w-0 space-y-2">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-6.5 w-72" />
            <Skeleton className="h-5 w-56" />
          </div>
          <div className="flex flex-col items-end gap-1">
            <Skeleton className="h-4 w-20" />
            <Skeleton className="h-6 w-44" />
            <Skeleton className="h-4 w-28" />
          </div>
        </div>
        <StageBarV2 reached={-1} />
        <div className="grid grid-cols-2 gap-x-6 gap-y-4 border-t border-border pt-5 sm:grid-cols-3">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="space-y-1">
              <Skeleton className="h-4 w-16" />
              <Skeleton className="h-5 w-28" />
            </div>
          ))}
        </div>
      </section>
      <section className="rounded-xl bg-card shadow-raised ring-1 ring-border">
        <header className="flex h-14 items-center justify-between border-b border-border px-6">
          <h2 className="text-heading text-foreground">Tracking history</h2>
          <Skeleton className="h-4 w-16" />
        </header>
        <div className="space-y-3 px-6 py-5">
          <Skeleton className="h-4 w-24" />
          {[0, 1, 2].map((i) => (
            <div key={i} className={cn(ROW, i < 2 && "pb-5")}>
              <Skeleton className="ml-auto h-4 w-14" />
              <span className="flex justify-center pt-1"><span className="size-2.5 rounded-full border-2 border-border" /></span>
              <div className="space-y-1">
                <Skeleton className={cn("h-5", i === 0 ? "w-64" : "w-48")} />
                <Skeleton className="h-4 w-32" />
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

/** Calm replacement for the dashed search icon: says which numbers work. */
export function TrackEmptyStateV2() {
  return (
    <div className="rounded-xl bg-card p-6 ring-1 ring-border">
      <p className="text-heading text-foreground">What you can track</p>
      <dl className="mt-4 grid gap-6 sm:grid-cols-2">
        <div>
          <dt className="text-label text-foreground">Arena shipment number</dt>
          <dd className="mt-1 text-body text-muted-foreground">
            Starts with ARN. It is on your booking confirmation and the Shipments page.
          </dd>
          <dd className="mt-2 font-mono text-label text-muted-foreground">ARN260130748291</dd>
        </div>
        <div>
          <dt className="text-label text-foreground">Carrier airway bill</dt>
          <dd className="mt-1 text-body text-muted-foreground">
            The number printed on the shipping label. Both numbers show the same updates.
          </dd>
        </div>
      </dl>
    </div>
  );
}

