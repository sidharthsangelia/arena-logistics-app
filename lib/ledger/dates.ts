/**
 * lib/ledger/dates.ts
 *
 * Calendar maths for the ledger, always in IST. A booking at 00:30 IST on 1
 * December belongs to December even though it is still 30 November in UTC, and
 * the ledger has to agree with the tax invoice, which is dated in IST.
 *
 * PURE MODULE: safe in the browser and in tests.
 */

const IST_OFFSET_MS = 330 * 60_000;

/** The first day the ledger covers: the start of FY 2026-27 (docs/adminLedger.md). */
export const LEDGER_HISTORY_START = "2026-04";

/** "2026-12" for the IST month containing this instant. */
export function istMonthKey(d: Date): string {
  const ist = new Date(d.getTime() + IST_OFFSET_MS);
  return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** The UTC instant at which an IST month starts. */
export function istMonthStart(monthKey: string): Date {
  const [y, m] = monthKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1) - IST_OFFSET_MS);
}

/** "2026-12" + n months. Negative n goes back. */
export function addMonthKey(monthKey: string, n: number): string {
  const [y, m] = monthKey.split("-").map(Number);
  const idx = y * 12 + (m - 1) + n;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, "0")}`;
}

/** Half-open [from, to) range covering the whole IST month. */
export function monthRange(monthKey: string): { from: Date; to: Date } {
  return { from: istMonthStart(monthKey), to: istMonthStart(addMonthKey(monthKey, 1)) };
}

/** "Dec 2026". */
export function monthLabel(monthKey: string): string {
  const [y, m] = monthKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-IN", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** Every month key from `from` to `to`, both included. */
export function monthKeysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let k = from; k <= to; k = addMonthKey(k, 1)) out.push(k);
  return out;
}

/** "2026-12-26" for the IST calendar day containing this instant. */
export function istDayKey(d: Date): string {
  const ist = new Date(d.getTime() + IST_OFFSET_MS);
  return ist.toISOString().slice(0, 10);
}

/** UTC instant of 00:00 IST on a "YYYY-MM-DD" day. */
export function istDayStart(dayKey: string): Date {
  const [y, m, d] = dayKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d) - IST_OFFSET_MS);
}

/** The Indian financial year start (1 April, IST) on or before this instant. */
export function financialYearStart(d: Date): Date {
  const key = istMonthKey(d);
  const [y, m] = key.split("-").map(Number);
  const fyYear = m >= 4 ? y : y - 1;
  return istMonthStart(`${fyYear}-04`);
}

/** Whole days between two instants, never negative. */
export function ageInDays(since: Date, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - since.getTime()) / 86_400_000));
}

/** Validates a "YYYY-MM-DD" string. */
export function isDayKey(v: unknown): v is string {
  return typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
}

/** Validates a "YYYY-MM" string. */
export function isMonthKey(v: unknown): v is string {
  return typeof v === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
}

/** The IST Monday-to-Monday week before the one containing `now`. */
export function lastWeekRange(now: Date): { from: Date; to: Date } {
  const key = istDayKey(now);
  const today = istDayStart(key);
  const istWeekday = new Date(`${key}T00:00:00Z`).getUTCDay(); // 0 Sun .. 6 Sat, of the IST day
  const sinceMonday = (istWeekday + 6) % 7;
  const thisMonday = new Date(today.getTime() - sinceMonday * 86_400_000);
  return { from: new Date(thisMonday.getTime() - 7 * 86_400_000), to: thisMonday };
}
