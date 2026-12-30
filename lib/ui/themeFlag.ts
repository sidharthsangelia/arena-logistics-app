/**
 * lib/ui/themeFlag.ts
 *
 * The redesigned look (docs/uiUxReview.md), on for everyone since 2026-12-26.
 * It needs no environment setting. Server only.
 *
 * The old look's code is still in place behind this one switch, so returning
 * false here brings it back. Once it is certain nobody needs it, remove this
 * file with the old branches it guards.
 *
 * Everything visual hangs off the `theme-v2` class on the app shell
 * (app/globals.css), which uiV2Class() supplies.
 */

import "server-only";

export function uiV2Enabled(): boolean {
  return true;
}

/** Class for the app shell. Undefined when the new look is off. */
export function uiV2Class(): string | undefined {
  return uiV2Enabled() ? "theme-v2" : undefined;
}
