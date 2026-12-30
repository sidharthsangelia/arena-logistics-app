/**
 * lib/ui/tone.ts
 *
 * The redesign's status system (docs/uiUxReview.md 5.2). Every status in the
 * app maps to one of five tones instead of its own hue:
 *
 *   neutral   nothing is happening: draft, cancelled, expired, off, written off
 *   info      in motion: booked, processing, in transit, out for delivery
 *   warning   needs the customer: pending payment, documents pending, unpaid
 *   danger    a problem: customs hold, overdue
 *   success   done: delivered, paid, collected
 *
 * The status configs keep their current classes for the current look and
 * append TONE_BADGE_V2 / TONE_DOT_V2, which only apply under `theme-v2`. So a
 * badge collapses to its tone everywhere at once without touching call sites.
 * Class strings are spelled out in full so Tailwind can see them.
 */

export type Tone = "neutral" | "info" | "warning" | "danger" | "success";

/** Appended to a status badge's className. Soft fill, toned text, no border. */
export const TONE_BADGE_V2: Record<Tone, string> = {
  neutral: "v2:border-transparent v2:bg-muted v2:text-muted-foreground",
  info: "v2:border-transparent v2:bg-primary-soft v2:text-primary-soft-foreground",
  warning: "v2:border-transparent v2:bg-tone-warning/12 v2:text-tone-warning-foreground",
  danger: "v2:border-transparent v2:bg-tone-danger/10 v2:text-tone-danger-foreground",
  success: "v2:border-transparent v2:bg-tone-success/10 v2:text-tone-success-foreground",
};

/** Appended to a status dot's className. */
export const TONE_DOT_V2: Record<Tone, string> = {
  neutral: "v2:bg-tone-neutral",
  info: "v2:bg-tone-info",
  warning: "v2:bg-tone-warning",
  danger: "v2:bg-tone-danger",
  success: "v2:bg-tone-success",
};

/** Dot colour for components built for the new look (StatusPill). */
export const TONE_DOT: Record<Tone, string> = {
  neutral: "bg-tone-neutral",
  info: "bg-tone-info",
  warning: "bg-tone-warning",
  danger: "bg-tone-danger",
  success: "bg-tone-success",
};

/** Label colour for components built for the new look (StatusPill). */
export const TONE_TEXT: Record<Tone, string> = {
  neutral: "text-muted-foreground",
  info: "text-foreground",
  warning: "text-tone-warning-foreground",
  danger: "text-tone-danger-foreground",
  success: "text-muted-foreground",
};
