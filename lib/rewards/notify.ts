/**
 * lib/rewards/notify.ts
 *
 * What the program tells an org, and how (rewardsSystem.md section 14). Server
 * only. Every function here never throws: a notice is a side effect of a ledger
 * write that already committed.
 *
 *   Event                          In-app   Email
 *   Points unlocked                yes      no (in the weekly summary)
 *   Points used by a member        yes      no
 *   Milestone, welcome,
 *   anniversary, top-up bonus      yes      yes
 *   Tier up, tier drop pending,
 *   tier down                      yes      yes
 *   Points expiring in 30 days     yes      yes
 *   New offer for the account      yes      when the admin asks
 *   Points adjusted by Arena       yes      no
 *
 * Every in-app row carries a dedupeKey built from the ledger fact, so a job
 * that re-runs, or a sync called twice, writes nothing new. The email is sent
 * only when the row was new, which makes it once-only too.
 *
 * Rewards talk only to the org: Org.email, never a business associate's client.
 */

import "server-only";

import * as Sentry from "@sentry/nextjs";

import { prisma } from "@/utils/db";
import { emitNotification } from "@/lib/notifications/emit";
import { sendArenaMessageEmails } from "@/lib/email/message/send";

const REWARDS_PATH = "/wallet?tab=rewards";

export function rupees(n: number): string {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(n);
}

function istDate(d: Date | string): string {
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" }).format(
    new Date(d),
  );
}

async function emailOrg(orgId: string, title: string, body: string): Promise<void> {
  try {
    const org = await prisma.org.findUnique({ where: { id: orgId }, select: { email: true, name: true } });
    if (!org?.email) return;
    await sendArenaMessageEmails({
      recipients: [{ orgId, label: org.name, email: org.email }],
      title,
      body,
      severity: "SUCCESS",
      linkLabel: "See your rewards",
      linkHref: REWARDS_PATH,
      tagType: "rewards",
    });
  } catch (error) {
    Sentry.captureException(error, { level: "warning", tags: { location: "rewards.emailOrg" } });
  }
}

async function tell(params: {
  orgId: string;
  dedupeKey: string;
  title: string;
  body: string;
  email?: boolean;
  shipmentId?: string | null;
  linkHref?: string;
  severity?: "INFO" | "SUCCESS" | "WARNING";
}): Promise<void> {
  const created = await emitNotification({
    kind: "REWARDS",
    orgId: params.orgId,
    title: params.title,
    body: params.body,
    severity: params.severity ?? "SUCCESS",
    linkHref: params.linkHref ?? REWARDS_PATH,
    shipmentId: params.shipmentId ?? null,
    dedupeKey: params.dedupeKey,
  });
  if (created && params.email) await emailOrg(params.orgId, params.title, params.body);
}

// ---------------------------------------------------------------------------

export async function notifyPointsUnlocked(p: {
  orgId: string;
  earnTxnId: string;
  points: number;
  shipmentId: string | null;
  shipmentNumber: string | null;
  expiresAt: Date;
}): Promise<void> {
  await tell({
    orgId: p.orgId,
    dedupeKey: `rewards-vested:${p.earnTxnId}`,
    title: `${rupees(p.points)} in points unlocked`,
    body: `${p.shipmentNumber ? `Shipment ${p.shipmentNumber} was delivered, so its points are ready to use.` : "Your points are ready to use."} They stay usable until ${istDate(p.expiresAt)}.`,
    shipmentId: p.shipmentId,
  });
}

export async function notifyPointsRedeemed(p: {
  orgId: string;
  redeemTxnId: string;
  points: number;
  shipmentId: string;
  shipmentNumber: string;
  byName: string | null;
}): Promise<void> {
  await tell({
    orgId: p.orgId,
    dedupeKey: `rewards-redeemed:${p.redeemTxnId}`,
    title: `${rupees(p.points)} in points used`,
    body: `${p.byName ?? "A member of your team"} used ${rupees(p.points)} in points on shipment ${p.shipmentNumber}.`,
    shipmentId: p.shipmentId,
    linkHref: `/shipments/${p.shipmentId}`,
    severity: "INFO",
  });
}

export type BonusNoticeKind = "WELCOME" | "MILESTONE" | "ANNIVERSARY" | "TOPUP_PENDING" | "TOPUP_UNLOCKED";

export async function notifyBonus(p: {
  orgId: string;
  txnId: string;
  kind: BonusNoticeKind;
  points: number;
  /** MILESTONE: the shipment count. ANNIVERSARY: the years. TOPUP: the rupees to book. */
  detail?: number;
}): Promise<void> {
  const r = rupees(p.points);
  const copy: Record<BonusNoticeKind, { title: string; body: string }> = {
    WELCOME: {
      title: `Welcome bonus: ${r} in points`,
      body: `Thank you for shipping with us. Your first delivered shipment earned a ${r} welcome bonus, ready to use on your next booking.`,
    },
    MILESTONE: {
      title: `Milestone reached: ${r} bonus`,
      body: `You have now had ${p.detail ?? "many"} shipments delivered with us. Here is ${r} in points to say thank you.`,
    },
    ANNIVERSARY: {
      title: `Happy anniversary: ${r} in points`,
      body: `It is ${p.detail ?? 1} ${p.detail === 1 ? "year" : "years"} since your first delivery with us. Here is ${r} in points to celebrate.`,
    },
    TOPUP_PENDING: {
      title: `Top-up bonus: ${r} in points on the way`,
      body: `Thank you for topping up. Your ${r} bonus unlocks once you have booked ${rupees(p.detail ?? 0)} of shipments after this top-up.`,
    },
    TOPUP_UNLOCKED: {
      title: `Top-up bonus unlocked: ${r} in points`,
      body: `Your top-up bonus of ${r} is now ready to use on your next booking.`,
    },
  };
  const c = copy[p.kind];
  await tell({ orgId: p.orgId, dedupeKey: `rewards-bonus:${p.kind}:${p.txnId}`, title: c.title, body: c.body, email: true });
}

export async function notifyTierChange(p: {
  orgId: string;
  periodMonth: string;
  direction: "UP" | "DOWN";
  tierName: string;
  earnPct: number;
  expiryMonths: number;
}): Promise<void> {
  const up = p.direction === "UP";
  await tell({
    orgId: p.orgId,
    dedupeKey: `rewards-tier:${p.orgId}:${p.periodMonth}`,
    title: up ? `You are now ${p.tierName}` : `Your tier is now ${p.tierName}`,
    body: up
      ? `Thank you for shipping with us. In ${p.tierName} you earn ${p.earnPct}% of freight back in points, and new points stay usable for ${p.expiryMonths} months.`
      : `Your tier has moved to ${p.tierName}, where you earn ${p.earnPct}% of freight back in points. Points you already have keep their dates. Ship regularly to move back up.`,
    email: true,
    severity: up ? "SUCCESS" : "INFO",
  });
}

export async function notifyDowngradePending(p: {
  orgId: string;
  periodMonth: string;
  tierName: string;
  decidedOn: string; // "YYYY-MM-DD"
}): Promise<void> {
  await tell({
    orgId: p.orgId,
    dedupeKey: `rewards-tier-warning:${p.orgId}:${p.periodMonth}`,
    title: `Keep your ${p.tierName} tier`,
    body: `Your recent shipping is below what ${p.tierName} needs. Ship with us before ${istDate(p.decidedOn)} to keep it.`,
    email: true,
    severity: "WARNING",
  });
}

export async function notifyPointsExpiring(p: { orgId: string; points: number; firstDate: Date }): Promise<void> {
  await tell({
    orgId: p.orgId,
    // One notice per first expiry date: the same batch is not announced twice.
    dedupeKey: `rewards-expiring:${p.orgId}:${p.firstDate.toISOString().slice(0, 10)}`,
    title: `${rupees(p.points)} in points expire soon`,
    body: `${rupees(p.points)} of your points expire on ${istDate(p.firstDate)}. Use them on your next booking so they are not lost.`,
    email: true,
    severity: "WARNING",
  });
}

export async function notifyNewOffer(p: { orgId: string; couponId: string; title: string; effect: string; email: boolean }): Promise<void> {
  await tell({
    orgId: p.orgId,
    dedupeKey: `rewards-offer:${p.couponId}:${p.orgId}`,
    title: `New offer for you: ${p.title}`,
    body: `${p.effect}. It shows on the last step of your next booking, ready to use with one tap.`,
    email: p.email,
  });
}

export async function notifyAdjustment(p: { orgId: string; txnId: string; points: number; credit: boolean; reason: string }): Promise<void> {
  await tell({
    orgId: p.orgId,
    dedupeKey: `rewards-adjust:${p.txnId}`,
    title: p.credit ? `${rupees(p.points)} in points added` : `${rupees(p.points)} in points removed`,
    body: `Arena ${p.credit ? "added" : "removed"} ${rupees(p.points)} in points: ${p.reason}`,
    severity: "INFO",
  });
}

/** The weekly summary (section 14): email only, never an inbox row. */
export async function sendWeeklySummary(p: {
  orgId: string;
  unlocked: number;
  earnedPending: number;
  used: number;
  available: number;
  expiringSoon: { points: number; firstDate: Date } | null;
}): Promise<void> {
  const lines: string[] = [];
  if (p.unlocked > 0) lines.push(`${rupees(p.unlocked)} in points unlocked as your shipments were delivered.`);
  if (p.earnedPending > 0) lines.push(`${rupees(p.earnedPending)} in points earned on new bookings, unlocking on delivery.`);
  if (p.used > 0) lines.push(`${rupees(p.used)} in points used on bookings.`);
  lines.push(`You have ${rupees(p.available)} in points ready to use.`);
  if (p.expiringSoon) lines.push(`${rupees(p.expiringSoon.points)} of them expire on ${istDate(p.expiringSoon.firstDate)}.`);
  await emailOrg(p.orgId, "Your rewards this week", lines.join("\n\n"));
}
