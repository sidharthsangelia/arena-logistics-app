"use client";

/**
 * A number that eases from its last value to the new one, so a changed balance
 * or saving reads as a change rather than a swap. Tabular digits keep its width
 * steady while it counts. Jumps straight there under reduced motion.
 */

import { useEffect, useRef, useState } from "react";

const inr = (n: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(n);

export function CountUp({
  value,
  from,
  duration = 700,
  format = inr,
  className,
}: {
  value: number;
  /** Start value on first mount. Defaults to the value itself (no count on first paint). */
  from?: number;
  duration?: number;
  format?: (n: number) => string;
  className?: string;
}) {
  const [shown, setShown] = useState(from ?? value);
  // Where the next count starts: the last frame painted. Only touched in effects.
  const lastShown = useRef(from ?? value);

  useEffect(() => {
    const start = lastShown.current;
    if (start === value) return;
    const instant = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    let frame = 0;
    const t0 = performance.now();
    const tick = (t: number) => {
      const p = instant ? 1 : Math.min(1, (t - t0) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      const next = Math.round(start + (value - start) * eased);
      lastShown.current = next;
      setShown(next);
      if (p < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, duration]);

  return <span className={className ? `tabular-nums ${className}` : "tabular-nums"}>{format(shown)}</span>;
}
