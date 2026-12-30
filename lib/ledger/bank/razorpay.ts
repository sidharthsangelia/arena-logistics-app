/**
 * lib/ledger/bank/razorpay.ts
 *
 * Razorpay's settlement recon report, turned into ledger rows. PURE MODULE.
 *
 * The report (GET /v1/settlements/recon/combined for one day) lists every
 * payment, refund and adjustment settled that day, each with its fee, the GST
 * on the fee, and the settlement it landed in. Amounts arrive in paise.
 */

const rupees = (paise: unknown) => Math.round(Number(paise ?? 0)) / 100;
const when = (unix: unknown) => (Number(unix) > 0 ? new Date(Number(unix) * 1000) : null);

export interface ReconItem {
  id: string;
  type: string;
  settlementId: string | null;
  settlementUtr: string | null;
  amount: number;
  fee: number;
  tax: number;
  credit: number;
  debit: number;
  method: string | null;
  orderId: string | null;
  occurredAt: Date;
  settledAt: Date | null;
}

export function mapReconItem(raw: Record<string, unknown>): ReconItem | null {
  const id = String(raw.entity_id ?? raw.payment_id ?? "");
  if (!id) return null;
  return {
    id,
    type: String(raw.type ?? "payment"),
    settlementId: raw.settlement_id ? String(raw.settlement_id) : null,
    settlementUtr: raw.settlement_utr ? String(raw.settlement_utr) : null,
    amount: rupees(raw.amount),
    fee: rupees(raw.fee),
    tax: rupees(raw.tax),
    credit: rupees(raw.credit),
    debit: rupees(raw.debit),
    method: raw.method ? String(raw.method) : null,
    orderId: raw.order_id ? String(raw.order_id) : null,
    occurredAt: when(raw.created_at) ?? new Date(),
    settledAt: when(raw.settled_at),
  };
}

export interface SettlementSummary {
  id: string;
  amount: number;
  fees: number;
  tax: number;
  utr: string | null;
  settledAt: Date | null;
}

/** One settlement per id: what landed is credits less debits. */
export function settlementsFromItems(items: readonly ReconItem[]): SettlementSummary[] {
  const by = new Map<string, SettlementSummary>();
  for (const i of items) {
    if (!i.settlementId) continue;
    const s = by.get(i.settlementId) ?? { id: i.settlementId, amount: 0, fees: 0, tax: 0, utr: i.settlementUtr, settledAt: i.settledAt };
    s.amount += i.credit - i.debit;
    s.fees += i.fee;
    s.tax += i.tax;
    s.utr ??= i.settlementUtr;
    if (i.settledAt && (!s.settledAt || i.settledAt > s.settledAt)) s.settledAt = i.settledAt;
    by.set(i.settlementId, s);
  }
  return [...by.values()].map((s) => ({
    ...s,
    amount: Math.round(s.amount * 100) / 100,
    fees: Math.round(s.fees * 100) / 100,
    tax: Math.round(s.tax * 100) / 100,
  }));
}
