"use client";

import { useEffect } from "react";

import { setUiV2 } from "@/lib/ui/uiV2Store";

/**
 * Rendered by the app shell with the flag's answer (lib/ui/themeFlag.ts), so
 * prop-driven pieces outside the shell, like the Toaster, can follow it.
 * Renders nothing.
 */
export function UiV2Marker({ enabled }: { enabled: boolean }) {
  useEffect(() => {
    setUiV2(enabled);
    return () => setUiV2(false);
  }, [enabled]);

  return null;
}
