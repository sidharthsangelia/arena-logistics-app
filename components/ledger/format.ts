/**
 * Money and percentage formatting for the ledger. Two decimals in tables so a
 * row matches the invoice; whole rupees on the summary cards so they read at a
 * glance. Dates are pinned to IST so server and browser agree.
 */

import { formatMoney as wholeRupees } from "@/utils/format";
import { formatMoney as exactRupees } from "@/lib/invoices/manual/config";

export function rupees(n: number | null | undefined): string {
  return n == null ? "Not known" : wholeRupees(n);
}

export function rupeesExact(n: number | null | undefined): string {
  return n == null ? "" : exactRupees(n);
}

export function pct(n: number | null | undefined): string {
  return n == null ? "Not known" : `${n.toFixed(1)}%`;
}

export function signedRupees(n: number): string {
  return `${n > 0 ? "+" : n < 0 ? "-" : ""}${wholeRupees(Math.abs(n))}`;
}

export function istDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
}
