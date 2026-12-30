/**
 * lib/ui/uiV2Store.ts
 *
 * Tells client components outside the app shell (the root Toaster) whether the
 * redesigned look is on. CSS does not need this: it matches :root:has(.theme-v2).
 * It is only for things set by props, such as where toasts appear.
 *
 * The shell renders <UiV2Marker enabled /> (components/ui/ui-v2-marker.tsx),
 * which writes here on mount and clears on unmount.
 */

import { useSyncExternalStore } from "react";

let enabled = false;
const listeners = new Set<() => void>();

export function setUiV2(next: boolean) {
  if (enabled === next) return;
  enabled = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useUiV2(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => enabled,
    () => false,
  );
}
