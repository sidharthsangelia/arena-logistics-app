"use client";

import * as React from "react";

export function rupees(n: number): string {
  return `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export type SaveStatus = "idle" | "saving" | "saved" | "error";

/**
 * Save `value` a moment after it stops changing. `flush` saves anything still
 * pending right now, so Issue never runs against a half-saved screen.
 */
export function useAutosave<T>(
  value: T,
  save: (value: T) => Promise<{ ok: boolean; error?: string }>,
  { enabled, delay = 600 }: { enabled: boolean; delay?: number },
): { status: SaveStatus; error: string | null; flush: () => Promise<boolean> } {
  const [status, setStatus] = React.useState<SaveStatus>("idle");
  const [error, setError] = React.useState<string | null>(null);
  const latest = React.useRef(value);
  const pending = React.useRef(false);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const first = React.useRef(true);
  const saveRef = React.useRef(save);
  React.useLayoutEffect(() => {
    saveRef.current = save;
  });

  const run = React.useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (!pending.current) return true;
    pending.current = false;
    setStatus("saving");
    const res = await saveRef.current(latest.current);
    if (res.ok) {
      setStatus("saved");
      setError(null);
      return true;
    }
    pending.current = true;
    setStatus("error");
    setError(res.error ?? "Could not save.");
    return false;
  }, []);

  React.useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (!enabled) return;
    latest.current = value;
    pending.current = true;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void run(), delay);
  }, [value, enabled, delay, run]);

  React.useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  return { status, error, flush: run };
}
