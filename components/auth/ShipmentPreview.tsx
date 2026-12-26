"use client";

/**
 * The tracking card on the sign-in and sign-up panel, playing one shipment's
 * journey on a slow loop (docs/uiUxReview.md 7.8).
 *
 * Built from the same pieces as the real tracking screen, so it cannot drift
 * from it. Decorative, hidden from screen readers. Places only, never a
 * carrier.
 *
 * Every beat adds one event: the headline crossfades, the history slides down
 * one row, and the stage bar fills when the beat starts a new stage. All of it
 * is transform and opacity inside boxes of a fixed size, so nothing around it
 * moves. It opens on "In transit", which is also the still picture people with
 * reduced motion get. It waits while off screen (phones never show the panel)
 * and while the pointer rests on it.
 */

import { useEffect, useRef, useState } from "react";

import { StageBarV2 } from "@/components/tracking/TrackResultV2";
import { StatusPill } from "@/components/ui/status-pill";
import { cn } from "@/lib/utils";

/** Oldest first. `stage` is the position on the five-step bar. */
const EVENTS = [
  { date: "30 Jan", status: "Rates compared", place: "Gurugram", stage: 0 },
  { date: "30 Jan", status: "Paid from wallet", place: "Gurugram", stage: 0 },
  { date: "30 Jan", status: "Booking confirmed", place: "Gurugram", stage: 0 },
  { date: "31 Jan", status: "Picked up from your door", place: "Gurugram", stage: 1 },
  { date: "31 Jan", status: "Export customs cleared", place: "New Delhi", stage: 2 },
  { date: "1 Feb", status: "Departed the origin hub", place: "New Delhi", stage: 2 },
  { date: "2 Feb", status: "Arrived in the destination city", place: "London", stage: 2 },
  { date: "3 Feb", status: "Out for delivery", place: "London", stage: 3 },
  { date: "3 Feb", status: "Delivered to the receiver", place: "London", stage: 4 },
] as const;

const STAGES = [
  { label: "Booked", tone: "info" },
  { label: "Picked up", tone: "info" },
  { label: "In transit", tone: "info" },
  { label: "Out for delivery", tone: "info" },
  { label: "Delivered", tone: "success" },
] as const;

/** The first beat already has a full history of three rows under it. */
const FIRST_BEAT = 2;
const OPENING_BEAT = 5;
const LAST_BEAT = EVENTS.length - 1;

const BEAT_MS = 1400;
/** Delivered is the end of the story, so it rests longer. */
const LAST_BEAT_MS = 4500;
const FADE_MS = 500;

const EASE = "duration-700 ease-[cubic-bezier(0.22,1,0.36,1)]";
/**
 * Text that swaps in place. The old line clears first and the new one follows,
 * because two half-faded lines on top of each other read as a smudge.
 */
const SWAP_IN = "duration-600 delay-150 ease-[cubic-bezier(0.22,1,0.36,1)]";
const SWAP_OUT = "opacity-0 duration-200 ease-out";
/** One history row: 37px of text and a 16px gap. */
const ROW_REM = 3.3125;

export function ShipmentPreview() {
  const cardRef = useRef<HTMLDivElement>(null);
  const [beat, setBeat] = useState<number>(OPENING_BEAT);
  // Remounts the moving parts on each loop, so they start over without
  // visibly running backwards.
  const [loop, setLoop] = useState(0);
  const [fading, setFading] = useState(false);
  const [visible, setVisible] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    observer.observe(card);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReducedMotion(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    // Once the fade has begun it always finishes, or a pause would leave the
    // card empty.
    if (fading) {
      const id = setTimeout(() => {
        setBeat(FIRST_BEAT);
        setLoop((n) => n + 1);
        setFading(false);
      }, FADE_MS);
      return () => clearTimeout(id);
    }
    if (!visible || hovered || reducedMotion) return;
    const atEnd = beat === LAST_BEAT;
    const id = setTimeout(
      () => (atEnd ? setFading(true) : setBeat(beat + 1)),
      atEnd ? LAST_BEAT_MS : BEAT_MS,
    );
    return () => clearTimeout(id);
  }, [beat, fading, visible, hovered, reducedMotion]);

  const stage = EVENTS[beat].stage;
  const fade = cn("transition-opacity duration-500 ease-out", fading && "opacity-0");

  return (
    <div
      ref={cardRef}
      aria-hidden
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className="w-full max-w-lg cursor-default select-none rounded-xl bg-card p-6 shadow-raised ring-1 ring-border"
    >
      <div className="flex items-start justify-between gap-6">
        <div key={`head-${loop}`} className={cn("min-w-0", fade)}>
          {/* Every pill and headline shares one grid cell, so the cell is
              always as wide as the longest and only opacity changes. */}
          <div className="grid justify-items-start">
            {STAGES.map((s, i) => (
              <StatusPill
                key={s.label}
                tone={s.tone}
                label={s.label}
                filled
                className={cn("[grid-area:1/1] transition-opacity", i === stage ? SWAP_IN : SWAP_OUT)}
              />
            ))}
          </div>
          <div className="mt-2 grid">
            {EVENTS.map((e, i) => (
              <p
                key={e.status}
                className={cn(
                  "[grid-area:1/1] text-lead text-foreground transition-[opacity,translate]",
                  i === beat ? SWAP_IN : SWAP_OUT,
                  i < beat && "-translate-y-1",
                  i > beat && "translate-y-1.5",
                )}
              >
                {e.status}
              </p>
            ))}
          </div>
          <p className="mt-0.5 text-body text-muted-foreground">New Delhi to London</p>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-meta text-muted-foreground">Shipment number</p>
          <p className="mt-0.5 font-mono text-label font-semibold text-foreground">ARN260130748291</p>
        </div>
      </div>

      <div key={`bar-${loop}`} className={cn("mt-6", fade)}>
        <StageBarV2 reached={stage} />
      </div>

      <div className="mt-6 border-t border-border pt-5">
        <ol key={`list-${loop}`} className={cn("relative h-[8.9375rem]", fade)}>
          {EVENTS.map((e, i) => {
            // 0 is the newest row, 1 and 2 sit under it. Events still to come
            // wait just above, older ones have slid out below.
            const slot = beat - i;
            const shown = slot >= 0 && slot <= 2;
            const current = slot === 0;
            return (
              <li
                key={e.status}
                style={{
                  transform: `translateY(${Math.min(Math.max(slot, -0.3), 2.4) * ROW_REM}rem)`,
                  // Rows glide together; only the fade differs, for the same
                  // reason as the headline.
                  transition: `transform 700ms cubic-bezier(0.22, 1, 0.36, 1), opacity ${
                    shown ? "500ms ease-out 200ms" : "180ms ease-out"
                  }`,
                }}
                className={cn(
                  "absolute inset-x-0 top-0 grid grid-cols-[4.5rem_0.75rem_minmax(0,1fr)] gap-x-3",
                  !shown && "opacity-0",
                )}
              >
                <span className="pt-px text-right text-meta tabular-nums text-muted-foreground">{e.date}</span>
                <span className="flex justify-center pt-1">
                  <span
                    className={cn(
                      "size-2.5 rounded-full border-2 transition-[background-color,border-color,box-shadow]",
                      EASE,
                      current
                        ? "border-primary bg-primary ring-4 ring-primary/15"
                        : "border-border bg-card ring-0 ring-primary/0",
                    )}
                  />
                </span>
                <span className="min-w-0">
                  <span
                    className={cn(
                      "block truncate text-body font-medium transition-colors",
                      EASE,
                      current ? "text-foreground" : "text-muted-foreground",
                    )}
                  >
                    {e.status}
                  </span>
                  <span className="block text-meta text-muted-foreground">{e.place}</span>
                </span>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
