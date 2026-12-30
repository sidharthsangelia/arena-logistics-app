/**
 * lib/ledger/vendors.server.ts
 *
 * The vendor side of the ledger (docs/adminLedger.md section 7): what we owe
 * each credit vendor and when, and what is left in each prepaid wallet.
 *
 * ── CREDIT VENDORS ──────────────────────────────────────────────────────────
 * Owed = posted invoices and debit notes, less credit notes, less payments and
 * TDS withheld. Payments settle the oldest bills first (rules.ts), so a bill's
 * paid state is worked out, never typed.
 *
 * ── PREPAID VENDORS ─────────────────────────────────────────────────────────
 * Balance from `walletSince` = opening + recharges + refunds + adjustments,
 * less what bookings took. What a booking took is not stored either: it is the
 * vendor's posted bill for it when there is one (paid from the wallet), and our
 * estimate with GST until then. A cancelled booking takes nothing, because the
 * vendor puts it back into the wallet itself; do not also type that refund.
 *
 * Callers do requireLedgerAccess().
 */

import "server-only";

import { cache } from "react";

import { prisma } from "@/utils/db";
import {
  ShipmentStatus,
  VendorBillPaidFrom,
  VendorBillStatus,
  VendorBillType,
  VendorPaymentMode,
} from "@/generated/prisma";
import { taxTreatmentFor } from "@/lib/invoices/tax/config";

import { estimateVendorCostExGst, round2 } from "./money";
import { VENDOR_SEED, WALLET_GAP_LIMIT_RUPEES, settleOldestFirst, type BillType } from "./vendorBills/rules";

const num = (d: { toNumber(): number } | null | undefined) => (d == null ? null : d.toNumber());

/** Creates any of the six vendors that are missing. Idempotent. */
export async function ensureVendors(): Promise<void> {
  const have = await prisma.vendor.count();
  if (have >= VENDOR_SEED.length) return;
  await prisma.vendor.createMany({
    data: VENDOR_SEED.map((v) => ({
      key: v.key,
      legalName: v.legalName,
      paymentMode: v.paymentMode,
      reader: v.reader,
    })),
    skipDuplicates: true,
  });
}

function signed(type: VendorBillType, total: number): number {
  return type === VendorBillType.CREDIT_NOTE ? -total : total;
}

// ---------------------------------------------------------------------------
// Credit vendors
// ---------------------------------------------------------------------------

export interface PayableBill {
  id: string;
  billNumber: string;
  type: BillType;
  billDate: string;
  dueDate: string | null;
  total: number;
  paid: number;
  outstanding: number;
  overdue: boolean;
}

export interface CreditPosition {
  billed: number;
  credited: number;
  paid: number;
  tdsWithheld: number;
  owed: number;
  dueIn7Days: number;
  overdue: number;
  bills: PayableBill[];
}

async function creditPositions(vendorIds: string[], now: Date): Promise<Map<string, CreditPosition>> {
  const [bills, payments] = await Promise.all([
    prisma.vendorBill.findMany({
      where: { vendorId: { in: vendorIds }, status: VendorBillStatus.POSTED, paidFrom: VendorBillPaidFrom.UNPAID },
      select: { id: true, vendorId: true, billNumber: true, type: true, billDate: true, dueDate: true, billTotal: true },
    }),
    prisma.vendorPayment.groupBy({
      by: ["vendorId"],
      where: { vendorId: { in: vendorIds }, reversedAt: null },
      _sum: { amount: true, tdsWithheld: true },
    }),
  ]);
  const paidBy = new Map(payments.map((p) => [p.vendorId, { amount: num(p._sum.amount) ?? 0, tds: num(p._sum.tdsWithheld) ?? 0 }]));
  const in7 = now.getTime() + 7 * 86_400_000;
  const out = new Map<string, CreditPosition>();

  for (const id of vendorIds) {
    const mine = bills.filter((b) => b.vendorId === id);
    const p = paidBy.get(id) ?? { amount: 0, tds: 0 };
    const settled = settleOldestFirst(
      mine.map((b) => ({ id: b.id, date: b.billDate.getTime(), total: b.billTotal.toNumber(), type: b.type })),
      p.amount + p.tds,
    );
    const billed = mine.filter((b) => b.type !== VendorBillType.CREDIT_NOTE).reduce((s, b) => s + b.billTotal.toNumber(), 0);
    const credited = mine.filter((b) => b.type === VendorBillType.CREDIT_NOTE).reduce((s, b) => s + b.billTotal.toNumber(), 0);
    const list: PayableBill[] = mine
      .map((b) => {
        const st = settled.get(b.id) ?? { paid: b.billTotal.toNumber(), outstanding: 0 };
        return {
          id: b.id,
          billNumber: b.billNumber,
          type: b.type,
          billDate: b.billDate.toISOString(),
          dueDate: b.dueDate?.toISOString() ?? null,
          total: b.billTotal.toNumber(),
          paid: st.paid,
          outstanding: st.outstanding,
          overdue: st.outstanding > 0 && b.dueDate != null && b.dueDate.getTime() < now.getTime(),
        };
      })
      .sort((a, b) => (a.billDate < b.billDate ? 1 : -1));
    out.set(id, {
      billed: round2(billed),
      credited: round2(credited),
      paid: round2(p.amount),
      tdsWithheld: round2(p.tds),
      owed: round2(billed - credited - p.amount - p.tds),
      dueIn7Days: round2(
        list.filter((b) => b.outstanding > 0 && b.dueDate && Date.parse(b.dueDate) <= in7).reduce((s, b) => s + b.outstanding, 0),
      ),
      overdue: round2(list.filter((b) => b.overdue).reduce((s, b) => s + b.outstanding, 0)),
      bills: list,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Prepaid wallets
// ---------------------------------------------------------------------------

export interface WalletPosition {
  since: string | null;
  topUps: number;
  billedFromWallet: number;
  estimatedUnbilled: number;
  unbilledCount: number;
  balance: number;
  lowBalance: boolean;
  lastCheck: { portalBalance: number; appBalance: number; gap: number; checkedAt: string; acknowledged: boolean } | null;
}

async function walletPosition(v: {
  id: string;
  key: string;
  walletSince: Date | null;
  lowBalanceThreshold: { toNumber(): number } | null;
}): Promise<WalletPosition> {
  const since = v.walletSince;
  const [txns, walletBills, legs, lastCheck] = await Promise.all([
    prisma.vendorWalletTxn.findMany({
      where: { vendorId: v.id, reversedAt: null, ...(since ? { date: { gte: since } } : {}) },
      select: { type: true, amount: true },
    }),
    prisma.vendorBill.findMany({
      where: {
        vendorId: v.id,
        status: VendorBillStatus.POSTED,
        paidFrom: VendorBillPaidFrom.VENDOR_WALLET,
        ...(since ? { billDate: { gte: since } } : {}),
      },
      select: { type: true, billTotal: true },
    }),
    since
      ? prisma.shipment.findMany({
          where: {
            bookedAt: { gte: since },
            status: {
              notIn: [ShipmentStatus.DRAFT, ShipmentStatus.PENDING_PAYMENT, ShipmentStatus.CANCELLED],
            },
            OR: [{ selectedVendorId: v.key }, { firstMileVendorId: v.key, pickupIncluded: true }],
          },
          select: {
            id: true,
            mode: true,
            selectedVendorId: true,
            firstMileVendorId: true,
            pickupIncluded: true,
            quotedTotal: true,
            firstMileCharge: true,
            markupPercentApplied: true,
            estimatedVendorCost: true,
            estimatedFirstMileCost: true,
            vendorBillLines: {
              where: { bill: { status: VendorBillStatus.POSTED } },
              select: { leg: true },
            },
          },
        })
      : Promise.resolve([]),
    prisma.vendorBalanceCheck.findFirst({
      where: { vendorId: v.id },
      orderBy: { checkedAt: "desc" },
      select: { portalBalance: true, appBalance: true, checkedAt: true, acknowledgedAt: true },
    }),
  ]);

  const topUps = txns.reduce((s, t) => s + t.amount.toNumber(), 0);
  const billedFromWallet = walletBills.reduce((s, b) => s + signed(b.type, b.billTotal.toNumber()), 0);

  let estimatedUnbilled = 0;
  let unbilledCount = 0;
  for (const s of legs) {
    const rate = taxTreatmentFor(s.mode).ratePercent;
    const markup = num(s.markupPercentApplied);
    const billedLegs = new Set(s.vendorBillLines.map((l) => l.leg));
    const withGst = (exGstCost: number | null) => (exGstCost == null ? 0 : exGstCost * (1 + rate / 100));
    if (s.selectedVendorId === v.key && !billedLegs.has("MAIN")) {
      estimatedUnbilled += withGst(num(s.estimatedVendorCost) ?? estimateVendorCostExGst(num(s.quotedTotal) ?? 0, markup, rate));
      unbilledCount += 1;
    }
    if (s.pickupIncluded && s.firstMileVendorId === v.key && !billedLegs.has("FIRST_MILE")) {
      estimatedUnbilled += withGst(
        num(s.estimatedFirstMileCost) ?? estimateVendorCostExGst(num(s.firstMileCharge) ?? 0, markup, rate),
      );
      unbilledCount += 1;
    }
  }

  const balance = round2(topUps - billedFromWallet - estimatedUnbilled);
  const threshold = num(v.lowBalanceThreshold);
  return {
    since: since?.toISOString() ?? null,
    topUps: round2(topUps),
    billedFromWallet: round2(billedFromWallet),
    estimatedUnbilled: round2(estimatedUnbilled),
    unbilledCount,
    balance,
    lowBalance: threshold != null && balance < threshold,
    lastCheck: lastCheck
      ? {
          portalBalance: lastCheck.portalBalance.toNumber(),
          appBalance: lastCheck.appBalance.toNumber(),
          gap: round2(lastCheck.portalBalance.toNumber() - lastCheck.appBalance.toNumber()),
          checkedAt: lastCheck.checkedAt.toISOString(),
          acknowledged: lastCheck.acknowledgedAt != null,
        }
      : null,
  };
}

/** For a new balance check: the balance as the ledger sees it right now. */
export async function currentWalletBalance(vendorId: string): Promise<number> {
  const v = await prisma.vendor.findUniqueOrThrow({
    where: { id: vendorId },
    select: { id: true, key: true, walletSince: true, lowBalanceThreshold: true },
  });
  return (await walletPosition(v)).balance;
}

// ---------------------------------------------------------------------------
// Summaries
// ---------------------------------------------------------------------------

export interface VendorSummary {
  id: string;
  key: string;
  name: string;
  paymentMode: "PREPAID" | "CREDIT";
  paymentTermsDays: number;
  reader: "AI" | "SHEET" | "MANUAL";
  active: boolean;
  credit: CreditPosition | null;
  wallet: WalletPosition | null;
  openLines: number;
  billsInReview: number;
}

async function loadVendorSummaries(now: Date): Promise<VendorSummary[]> {
  await ensureVendors();
  const vendors = await prisma.vendor.findMany({ orderBy: [{ active: "desc" }, { legalName: "asc" }] });
  const creditIds = vendors.filter((v) => v.paymentMode === VendorPaymentMode.CREDIT).map((v) => v.id);
  const [credit, wallets, open, review] = await Promise.all([
    creditPositions(creditIds, now),
    Promise.all(
      vendors.filter((v) => v.paymentMode === VendorPaymentMode.PREPAID).map(async (v) => [v.id, await walletPosition(v)] as const),
    ),
    prisma.vendorBillLine.groupBy({
      by: ["billId"],
      where: { status: { in: ["DISPUTE", "UNMATCHED", "DUPLICATE"] }, bill: { status: { not: VendorBillStatus.VOID } } },
      _count: true,
    }),
    prisma.vendorBill.groupBy({
      by: ["vendorId"],
      where: { status: { in: [VendorBillStatus.NEEDS_REVIEW, VendorBillStatus.READING] } },
      _count: true,
    }),
  ]);
  const walletBy = new Map(wallets);
  const billVendor = new Map(
    (await prisma.vendorBill.findMany({ where: { id: { in: open.map((o) => o.billId) } }, select: { id: true, vendorId: true } })).map(
      (b) => [b.id, b.vendorId],
    ),
  );
  const openBy = new Map<string, number>();
  for (const o of open) {
    const vid = billVendor.get(o.billId);
    if (vid) openBy.set(vid, (openBy.get(vid) ?? 0) + o._count);
  }
  const reviewBy = new Map(review.map((r) => [r.vendorId, r._count]));

  return vendors.map((v) => ({
    id: v.id,
    key: v.key,
    name: v.tradeName || v.legalName,
    paymentMode: v.paymentMode,
    paymentTermsDays: v.paymentTermsDays,
    reader: v.reader,
    active: v.active,
    credit: credit.get(v.id) ?? null,
    wallet: walletBy.get(v.id) ?? null,
    openLines: openBy.get(v.id) ?? 0,
    billsInReview: reviewBy.get(v.id) ?? 0,
  }));
}

/** One load per request, shared by every section that asks. */
export const listVendorSummaries = cache((nowIso?: string) =>
  loadVendorSummaries(nowIso ? new Date(nowIso) : new Date()),
);

export interface VendorTotals {
  owedToCredit: number;
  dueIn7Days: number;
  overdue: number;
  walletsHeld: number;
  lowWallets: { name: string; balance: number }[];
  walletGaps: { name: string; gap: number }[];
}

export function vendorTotals(list: readonly VendorSummary[]): VendorTotals {
  return {
    owedToCredit: round2(list.reduce((s, v) => s + (v.credit?.owed ?? 0), 0)),
    dueIn7Days: round2(list.reduce((s, v) => s + (v.credit?.dueIn7Days ?? 0), 0)),
    overdue: round2(list.reduce((s, v) => s + (v.credit?.overdue ?? 0), 0)),
    walletsHeld: round2(list.reduce((s, v) => s + Math.max(0, v.wallet?.balance ?? 0), 0)),
    lowWallets: list.filter((v) => v.wallet?.lowBalance).map((v) => ({ name: v.name, balance: v.wallet!.balance })),
    walletGaps: list
      .filter((v) => v.wallet?.lastCheck && !v.wallet.lastCheck.acknowledged && Math.abs(v.wallet.lastCheck.gap) > WALLET_GAP_LIMIT_RUPEES)
      .map((v) => ({ name: v.name, gap: v.wallet!.lastCheck!.gap })),
  };
}

export interface VendorDetail extends VendorSummary {
  vendor: {
    legalName: string;
    tradeName: string | null;
    gstin: string | null;
    pan: string | null;
    stateCode: string | null;
    tdsPercent: number;
    reader: "AI" | "SHEET" | "MANUAL";
    lowBalanceThreshold: number | null;
    walletSince: string | null;
    notes: string | null;
  };
  payments: {
    id: string;
    amount: number;
    tdsWithheld: number;
    paidAt: string;
    method: string;
    reference: string | null;
    note: string | null;
    reversed: boolean;
    createdByName: string | null;
  }[];
  walletTxns: {
    id: string;
    type: string;
    amount: number;
    date: string;
    reference: string | null;
    note: string | null;
    reversed: boolean;
  }[];
  checks: { id: string; portalBalance: number; appBalance: number; checkedAt: string; acknowledged: boolean; note: string | null }[];
}

export async function getVendorDetail(id: string, now: Date = new Date()): Promise<VendorDetail | null> {
  const v = await prisma.vendor.findUnique({ where: { id } });
  if (!v) return null;
  const [summary] = (await listVendorSummaries(now.toISOString())).filter((s) => s.id === id);
  const [payments, txns, checks] = await Promise.all([
    prisma.vendorPayment.findMany({ where: { vendorId: id }, orderBy: { paidAt: "desc" }, take: 200 }),
    prisma.vendorWalletTxn.findMany({ where: { vendorId: id }, orderBy: { date: "desc" }, take: 200 }),
    prisma.vendorBalanceCheck.findMany({ where: { vendorId: id }, orderBy: { checkedAt: "desc" }, take: 50 }),
  ]);
  return {
    ...summary,
    vendor: {
      legalName: v.legalName,
      tradeName: v.tradeName,
      gstin: v.gstin,
      pan: v.pan,
      stateCode: v.stateCode,
      tdsPercent: v.tdsPercent.toNumber(),
      reader: v.reader,
      lowBalanceThreshold: num(v.lowBalanceThreshold),
      walletSince: v.walletSince?.toISOString() ?? null,
      notes: v.notes,
    },
    payments: payments.map((p) => ({
      id: p.id,
      amount: p.amount.toNumber(),
      tdsWithheld: p.tdsWithheld.toNumber(),
      paidAt: p.paidAt.toISOString(),
      method: p.method,
      reference: p.reference,
      note: p.note,
      reversed: p.reversedAt != null,
      createdByName: p.createdByName,
    })),
    walletTxns: txns.map((t) => ({
      id: t.id,
      type: t.type,
      amount: t.amount.toNumber(),
      date: t.date.toISOString(),
      reference: t.reference,
      note: t.note,
      reversed: t.reversedAt != null,
    })),
    checks: checks.map((c) => ({
      id: c.id,
      portalBalance: c.portalBalance.toNumber(),
      appBalance: c.appBalance.toNumber(),
      checkedAt: c.checkedAt.toISOString(),
      acknowledged: c.acknowledgedAt != null,
      note: c.acknowledgedNote,
    })),
  };
}

