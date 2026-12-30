/**
 * lib/inngest/functions/ledgerWeekly.ts
 *
 * The admin ledger's Monday summary email, 09:00 IST (docs/adminLedger.md
 * section 11). Does nothing until LEDGER_ALLOWED_USER_IDS is set. One step:
 * a retry rebuilds the same figures and sends at most one or two emails.
 */

import { sendWeeklySummary } from "@/lib/ledger/weekly.server";

import { inngest } from "../client";

export const ledgerWeekly = inngest.createFunction(
  {
    id: "ledger-weekly-summary",
    name: "Ledger: weekly summary email",
    triggers: [{ cron: "TZ=Asia/Kolkata 0 9 * * 1" }],
    concurrency: [{ limit: 1 }],
    retries: 1,
  },
  async ({ step }) => {
    if (!process.env.LEDGER_ALLOWED_USER_IDS?.trim()) return { skipped: "no ledger users configured" };
    const sent = await step.run("send-summary", () => sendWeeklySummary());
    return { sent };
  },
);
