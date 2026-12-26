"use client";

import { useEffect, useLayoutEffect, useRef } from "react";

import { cn } from "@/lib/utils";

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

// ---------------------------------------------------------------------------
// TabIndicator: the underline that slides between tabs (docs/uiUxReview.md 5.6).
//
// Put it last inside a `relative group/tabs` container whose current tab carries
// `data-active="true"`. Until it has measured, the tab draws its own underline;
// the container then gets `data-indicator="on"` and the tab hands over, so there
// is an underline before JavaScript and never two. The old look never shows it.
//
// Styles are written straight to the element, not through state: the underline
// moves in the same frame as the tab, with no extra render.
// ---------------------------------------------------------------------------

export function TabIndicator({ className }: { className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);

  // Runs after every render on purpose: which tab is active is in the DOM.
  useIsoLayoutEffect(() => {
    const bar = ref.current;
    const list = bar?.parentElement;
    if (!bar || !list) return;

    const place = () => {
      const active = list.querySelector<HTMLElement>('[data-active="true"]');
      if (!active) {
        delete list.dataset.indicator;
        return;
      }
      bar.style.width = `${active.offsetWidth}px`;
      bar.style.transform = `translateX(${active.offsetLeft}px)`;
      list.dataset.indicator = "on";
    };

    place();
    const observer = new ResizeObserver(place);
    observer.observe(list);
    return () => observer.disconnect();
  });

  return (
    <span
      ref={ref}
      aria-hidden
      className={cn(
        "pointer-events-none absolute bottom-0 left-0 hidden h-0.5 rounded-full bg-primary",
        "v2:group-data-[indicator=on]/tabs:block",
        "motion-safe:transition-[transform,width] motion-safe:duration-200 motion-safe:ease-settle",
        className,
      )}
    />
  );
}
