/**
 * lib/inngest/functions/ledgerRazorpaySync.ts
 *
 * Pulls Razorpay's settlement recon report into the ledger (docs/adminLedger.md
 * section 8): every top-up's fee, the GST on it, and the settlement and UTR it
 * landed in. Daily at 07:30 IST for the last 7 days (late settlements and
 * adjustments arrive for a few days), and on demand for any range.
 *
 * One step per day, so a retry never fetches a finished day again, and each
 * step is one or two short Razorpay calls.
 */

import * as Sentry from "@sentry/nextjs";

import { razorpayConfigured, syncRazorpayDay } from "@/lib/ledger/bank/razorpay.server";
import { istDayKey } from "@/lib/ledger/dates";

import { inngest, razorpaySyncRequested } from "../client";

const MAX_DAYS = 300;

function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  const end = Date.parse(`${to}T00:00:00Z`);
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= end && out.length < MAX_DAYS; t += 86_400_000) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

export const ledgerRazorpayDaily = inngest.createFunction(
  {
    id: "ledger-razorpay-daily",
    name: "Ledger: pull Razorpay settlements (daily)",
    triggers: [{ cron: "TZ=Asia/Kolkata 30 7 * * *" }],
    concurrency: [{ limit: 1, key: "\"razorpay-sync\"" }],
    retries: 2,
    onFailure: async ({ error }) => {
      Sentry.captureException(error, { tags: { location: "ledgerRazorpayDaily" } });
    },
  },
  async ({ step }) => {
    if (!razorpayConfigured()) return { skipped: "Razorpay keys are not set" };
    const today = istDayKey(new Date());
    const from = istDayKey(new Date(Date.now() - 7 * 86_400_000));
    const days = daysBetween(from, today);
    let items = 0;
    for (const day of days) items += await step.run(`day-${day}`, () => syncRazorpayDay(day));
    return { days: days.length, items };
  },
);

export const ledgerRazorpayRange = inngest.createFunction(
  {
    id: "ledger-razorpay-range",
    name: "Ledger: pull Razorpay settlements (range)",
    triggers: [razorpaySyncRequested],
    concurrency: [{ limit: 1, key: "\"razorpay-sync\"" }],
    retries: 2,
    onFailure: async ({ error }) => {
      Sentry.captureException(error, { tags: { location: "ledgerRazorpayRange" } });
    },
  },
  async ({ event, step }) => {
    if (!razorpayConfigured()) return { skipped: "Razorpay keys are not set" };
    const days = daysBetween(event.data.from, event.data.to);
    let items = 0;
    for (const day of days) items += await step.run(`day-${day}`, () => syncRazorpayDay(day));
    return { days: days.length, items };
  },
);
