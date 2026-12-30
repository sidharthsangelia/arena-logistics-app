/**
 * lib/ledger/weekly.server.ts
 *
 * The Monday summary email (docs/adminLedger.md section 11): last week's gross
 * margin, how much of it is still estimated, the loss-makers, and what is owed
 * to us. Sent to each user on LEDGER_ALLOWED_USER_IDS. The link opens the
 * ledger, which still asks for the PIN.
 *
 * Phase 2 adds what we owe vendors this week, wallets running low and how
 * much waits in the Inbox.
 */

import "server-only";

import { clerkClient } from "@clerk/nextjs/server";
import * as Sentry from "@sentry/nextjs";

import { sendArenaMessageEmails } from "@/lib/email/message/send";

import { ledgerAllowedUserIds } from "./access.server";
import { LATE_AFTER_DAYS, LEDGER_BASE_PATH } from "./config";
import { getCustomerBalances } from "./customers.server";
import { istDayKey, lastWeekRange } from "./dates";
import { totalsOf } from "./pnl";
import { loadPnlRows } from "./pnl.server";
import { rupeesPlain } from "./text";
import { listVendorSummaries, vendorTotals } from "./vendors.server";
import { inboxCount } from "./vendorBills/queries.server";
import { gatewayFees, getMoneyPositions } from "./bank/bank.server";

export async function buildWeeklySummary(now: Date = new Date()): Promise<{ title: string; body: string }> {
  const { from, to } = lastWeekRange(now);
  const [rows, balances, vendors, inbox, fees, money] = await Promise.all([
    loadPnlRows(from, to),
    getCustomerBalances(now),
    listVendorSummaries(),
    inboxCount(),
    gatewayFees(from, to),
    getMoneyPositions(),
  ]);
  const vt = vendorTotals(vendors);
  const t = totalsOf(rows);
  const losses = rows.filter((r) => r.isLoss).sort((a, b) => (a.margin ?? 0) - (b.margin ?? 0));

  const lastDay = istDayKey(new Date(to.getTime() - 1));
  const lines: string[] = [];
  lines.push(
    `Week of ${istDayKey(from)} to ${lastDay}: gross margin ${rupeesPlain(t.margin)}` +
      (t.marginPct != null ? ` (${t.marginPct.toFixed(1)}% of ${rupeesPlain(t.revenueWithCost)} revenue)` : "") +
      ` on ${t.count} sales.`,
  );
  if (fees > 0) lines.push(`Payment gateway fees were ${rupeesPlain(fees)}, leaving ${rupeesPlain(t.margin - fees)}.`);
  if (t.estimatedSharePct > 0) {
    lines.push(`${Math.round(t.estimatedSharePct)}% of that revenue is still on estimated vendor cost, so the figure may move once bills are matched.`);
  }
  if (t.revenueNoCost > 0) lines.push(`${rupeesPlain(t.revenueNoCost)} of revenue has no vendor cost recorded and is left out.`);
  if (losses.length > 0) {
    lines.push(
      `${losses.length} sale${losses.length === 1 ? "" : "s"} lost money:\n` +
        losses
          .slice(0, 5)
          .map((r) => `${r.reference}, ${r.customerName}: ${rupeesPlain(r.margin ?? 0)}`)
          .join("\n"),
    );
  } else {
    lines.push("No sale lost money.");
  }
  lines.push(
    `Owed to us: ${rupeesPlain(balances.totals.owed)} from ${balances.totals.customersOwing} customer${balances.totals.customersOwing === 1 ? "" : "s"}, of which ${rupeesPlain(balances.totals.late)} is over ${LATE_AFTER_DAYS} days.`,
  );
  if (vt.dueIn7Days > 0 || vt.overdue > 0) {
    lines.push(
      `We owe vendors ${rupeesPlain(vt.dueIn7Days)} falling due this week` +
        (vt.overdue > 0 ? `, and ${rupeesPlain(vt.overdue)} is already overdue.` : "."),
    );
  }
  if (vt.lowWallets.length > 0) {
    lines.push(`Vendor wallets running low: ${vt.lowWallets.map((w) => `${w.name} ${rupeesPlain(w.balance)}`).join(", ")}.`);
  }
  if (money.unmatchedLines > 0) lines.push(`${money.unmatchedLines} bank line${money.unmatchedLines === 1 ? "" : "s"} still to match.`);
  if (money.cod.owedToCustomers > 0) lines.push(`COD to pay customers: ${rupeesPlain(money.cod.owedToCustomers)}.`);
  lines.push(inbox > 0 ? `${inbox} item${inbox === 1 ? "" : "s"} wait in the ledger Inbox.` : "The ledger Inbox is empty.");
  lines.push("Gross margin is before office expenses. Open the ledger for the detail; it asks for your PIN.");

  return { title: `Ledger: last week's margin ${rupeesPlain(t.margin)}`, body: lines.join("\n\n") };
}

/** Sends to every allowlisted user with an email address. Returns how many. */
export async function sendWeeklySummary(now: Date = new Date()): Promise<number> {
  const ids = [...ledgerAllowedUserIds()];
  if (ids.length === 0) return 0;

  const client = await clerkClient();
  const recipients: { orgId: string; label: string; email: string | null }[] = [];
  for (const id of ids) {
    try {
      const user = await client.users.getUser(id);
      recipients.push({
        orgId: "arena-ledger",
        label: [user.firstName, user.lastName].filter(Boolean).join(" ") || "Arena",
        email: user.primaryEmailAddress?.emailAddress ?? null,
      });
    } catch (error) {
      Sentry.captureException(error, { tags: { location: "ledger.sendWeeklySummary" }, extra: { userId: id } });
    }
  }
  if (recipients.length === 0) return 0;

  const { title, body } = await buildWeeklySummary(now);
  return sendArenaMessageEmails({
    recipients,
    title,
    body,
    severity: "INFO",
    linkLabel: "Open the ledger",
    linkHref: LEDGER_BASE_PATH,
    tagType: "ledger_weekly",
  });
}
