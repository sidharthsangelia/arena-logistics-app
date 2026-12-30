import { clsx, type ClassValue } from "clsx"
import { extendTailwindMerge } from "tailwind-merge"
import type { OrgPlan, QuoteStatus } from "@/generated/prisma";

// The redesign's type scale (app/globals.css @theme). Without this,
// tailwind-merge reads `text-label` as a colour and drops it when a real
// colour class sits next to it.
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      "font-size": [
        { text: ["display", "title", "lead", "heading", "body", "label", "meta"] },
      ],
    },
  },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}





export function formatDate(date: Date | string): string {
  const d = typeof date === "string" ? new Date(date) : date;
  return new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    // Pin the zone so SSR (UTC) and the browser (IST) agree on the day and
    // don't trigger a hydration mismatch for timestamps near midnight UTC.
    timeZone: "Asia/Kolkata",
  }).format(d);
}

/**
 * Rupee amounts, with the grouping Indian readers expect (1,20,000 rather than
 * 120,000). Two decimal places always, so a column of balances lines up on the
 * point instead of ragging.
 */
export function formatInr(amount: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return (parts[0]![0] + parts[1]![0]).toUpperCase();
}

export const PLAN_LABELS: Record<OrgPlan, string> = {
  FREE: "Free",
  STARTER: "Starter",
  GROWTH: "Growth",
  ENTERPRISE: "Enterprise",
};

export const QUOTE_STATUS_LABELS: Record<QuoteStatus, string> = {
  DRAFT: "Draft",
  SENT: "Sent",
  ACCEPTED: "Accepted",
  EXPIRED: "Expired",
  CANCELLED: "Cancelled",
};

/**
 * Prisma Decimal fields don't survive a plain Number() cast reliably across
 * versions — this handles both the decimal.js-style object (toNumber) and
 * plain numbers/strings.
 */
export function decimalToNumber(value: unknown): number {
  if (typeof value === "number") return value;
  if (value && typeof (value as { toNumber?: () => number }).toNumber === "function") {
    return (value as { toNumber: () => number }).toNumber();
  }
  return Number(value);
}