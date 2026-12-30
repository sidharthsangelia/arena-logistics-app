/**
 * lib/ledger/bank/razorpay.server.ts
 *
 * Pulls Razorpay's settlement recon report into the ledger, one IST day at a
 * time (lib/inngest/functions/ledgerRazorpaySync.ts calls this). Uses the same
 * RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET as wallet top-ups; read-only calls.
 */

import "server-only";

import { prisma } from "@/utils/db";

import { mapReconItem, settlementsFromItems, type ReconItem } from "./razorpay";

const BASE = "https://api.razorpay.com/v1";
const PAGE = 1000;

export function razorpayConfigured(): boolean {
  return Boolean(process.env.RAZORPAY_KEY_ID?.trim() && process.env.RAZORPAY_KEY_SECRET?.trim());
}

async function get(path: string): Promise<Record<string, unknown>> {
  const auth = Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString("base64");
  const res = await fetch(`${BASE}${path}`, {
    headers: { Authorization: `Basic ${auth}` },
    signal: AbortSignal.timeout(30_000),
  });
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok || !json) {
    const err = (json?.error as { description?: string } | undefined)?.description;
    throw new Error(`Razorpay ${path} failed: ${err ?? res.status}`);
  }
  return json;
}

/** Every item settled on one IST day ("YYYY-MM-DD"). */
export async function fetchReconDay(day: string): Promise<ReconItem[]> {
  const [y, m, d] = day.split("-").map(Number);
  const out: ReconItem[] = [];
  for (let skip = 0; ; skip += PAGE) {
    const json = await get(`/settlements/recon/combined?year=${y}&month=${m}&day=${d}&count=${PAGE}&skip=${skip}`);
    const items = (json.items as Record<string, unknown>[] | undefined) ?? [];
    for (const raw of items) {
      const it = mapReconItem(raw);
      if (it) out.push(it);
    }
    if (items.length < PAGE) break;
  }
  return out;
}

/** Fetch and store one day. Idempotent: rows are upserted by Razorpay's ids. */
export async function syncRazorpayDay(day: string): Promise<number> {
  const items = await fetchReconDay(day);
  const settlements = settlementsFromItems(items);
  await prisma.$transaction(
    async (tx) => {
      for (const s of settlements) {
        await tx.razorpaySettlement.upsert({
          where: { id: s.id },
          create: { id: s.id, amount: s.amount, fees: s.fees, tax: s.tax, utr: s.utr, status: "processed", settledAt: s.settledAt },
          update: { amount: s.amount, fees: s.fees, tax: s.tax, utr: s.utr, settledAt: s.settledAt },
        });
      }
      for (const i of items) {
        const data = {
          type: i.type,
          settlementId: i.settlementId,
          amount: i.amount,
          fee: i.fee,
          tax: i.tax,
          credit: i.credit,
          debit: i.debit,
          method: i.method,
          orderId: i.orderId,
          occurredAt: i.occurredAt,
          settledAt: i.settledAt,
        };
        await tx.razorpaySettlementItem.upsert({ where: { id: i.id }, create: { id: i.id, ...data }, update: data });
      }
      await tx.razorpaySyncDay.upsert({
        where: { day },
        create: { day, items: items.length },
        update: { items: items.length, syncedAt: new Date() },
      });
    },
    { timeout: 60_000 },
  );
  return items.length;
}
