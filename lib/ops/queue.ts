/**
 * lib/ops/queue.ts
 *
 * The rules behind the ops overview's queue (docs/uiUxReview.md 7.10): which
 * bookings are waiting on Arena, what each is waiting for, and how long is too
 * long. Pure functions, so the rules are tested without a database.
 */

import type { ShipmentStatus } from "@/generated/prisma";

const HOUR = 3_600_000;

/** Statuses where the next move is ours, in the words of that move. */
export const QUEUE_RULES = {
  BOOKED: { waitingFor: "Not started yet", lateAfterHours: 4 },
  PROCESSING: { waitingFor: "To hand over to the carrier", lateAfterHours: 24 },
  DOCUMENTS_PENDING: { waitingFor: "Papers from the customer", lateAfterHours: 48 },
  CUSTOMS_HOLD: { waitingFor: "Customs to release it", lateAfterHours: 24 },
  ON_HOLD: { waitingFor: "Someone to take it off hold", lateAfterHours: 24 },
} as const satisfies Partial<Record<ShipmentStatus, { waitingFor: string; lateAfterHours: number }>>;

export type QueueStatus = keyof typeof QUEUE_RULES;

export const QUEUE_STATUSES = Object.keys(QUEUE_RULES) as QueueStatus[];

export function isLate(status: QueueStatus, sinceIso: string, now: Date): boolean {
  return now.getTime() - new Date(sinceIso).getTime() > QUEUE_RULES[status].lateAfterHours * HOUR;
}

/** "25 min", "3h", "2 days". How long something has sat there. */
export function waitLabel(sinceIso: string, now: Date): string {
  const ms = Math.max(0, now.getTime() - new Date(sinceIso).getTime());
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h`;
  return `${Math.floor(hours / 24)} days`;
}

/** Late ones first, and the longest wait first within each half. */
export function sortQueue<T extends { status: QueueStatus; sinceIso: string }>(rows: T[], now: Date): T[] {
  return [...rows].sort((a, b) => {
    const late = Number(isLate(b.status, b.sinceIso, now)) - Number(isLate(a.status, a.sinceIso, now));
    return late || a.sinceIso.localeCompare(b.sinceIso);
  });
}
