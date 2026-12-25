/**
 * lib/celebrate.ts
 *
 * The one confetti helper for the app (client only). Kept deliberately quiet:
 * a small, quick burst in a restrained palette, never a screen-filling shower.
 *
 *   spark  a coupon applied, points switched on, points unlocked in the header.
 *          Fires from the element that changed.
 *   pop    a booking confirmed with savings or points earned.
 *   party  rare moments only: a tier up, a milestone, a welcome bonus.
 *
 * Nothing fires for people who ask for reduced motion. canvas-confetti is
 * loaded on first use, so pages that never celebrate never download it.
 */

export type CelebrationSize = "spark" | "pop" | "party";

// Gold, emerald and two neutrals: reads as "reward" without shouting.
const COLOURS = ["#d4a017", "#f2c94c", "#10b981", "#a7f3d0", "#e5e7eb", "#1f2937"];

function reducedMotion(): boolean {
  return typeof window === "undefined" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

/** Viewport-relative origin (0..1) of an element's centre, or a sensible default. */
function originOf(from: Element | null | undefined, fallbackY: number) {
  if (!from || typeof window === "undefined") return { x: 0.5, y: fallbackY };
  const r = from.getBoundingClientRect();
  return {
    x: Math.min(1, Math.max(0, (r.left + r.width / 2) / window.innerWidth)),
    y: Math.min(1, Math.max(0, (r.top + r.height / 2) / window.innerHeight)),
  };
}

export function celebrate(size: CelebrationSize = "spark", from?: Element | null): void {
  if (reducedMotion()) return;
  void import("canvas-confetti").then(({ default: confetti }) => {
    const base = { colors: COLOURS, disableForReducedMotion: true, zIndex: 60, scalar: 0.8 } as const;
    if (size === "spark") {
      confetti({ ...base, origin: originOf(from, 0.5), particleCount: 28, spread: 55, startVelocity: 22, gravity: 1.1, ticks: 90 });
      return;
    }
    if (size === "pop") {
      const origin = originOf(from, 0.35);
      confetti({ ...base, origin, particleCount: 60, spread: 70, startVelocity: 32, ticks: 130 });
      setTimeout(() => confetti({ ...base, origin, particleCount: 30, spread: 100, startVelocity: 20, ticks: 110 }), 160);
      return;
    }
    // party: two side cannons, then a soft centre burst.
    confetti({ ...base, origin: { x: 0.15, y: 0.4 }, angle: 60, particleCount: 50, spread: 60, startVelocity: 40, ticks: 160 });
    confetti({ ...base, origin: { x: 0.85, y: 0.4 }, angle: 120, particleCount: 50, spread: 60, startVelocity: 40, ticks: 160 });
    setTimeout(() => confetti({ ...base, origin: { x: 0.5, y: 0.3 }, particleCount: 40, spread: 90, startVelocity: 25, ticks: 140 }), 220);
  });
}
