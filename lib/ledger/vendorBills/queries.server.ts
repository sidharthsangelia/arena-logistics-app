/**
 * lib/ledger/vendorBills/queries.server.ts
 *
 * Reads for the Vendor bills tab, a bill's review screen and the Inbox.
 * Callers do requireLedgerAccess().
 */

import "server-only";

import { prisma } from "@/utils/db";
import { BankLineStatus, VendorBillLineStatus, VendorBillStatus } from "@/generated/prisma";

import { listVendorSummaries, vendorTotals } from "../vendors.server";
import type { BillCheck, BillReader, BillStatus, BillType, LineStatus } from "./rules";
import { WALLET_GAP_LIMIT_RUPEES } from "./rules";

export interface BillListRow {
  id: string;
  vendorId: string;
  vendorName: string;
  type: BillType;
  billNumber: string;
  billDate: string;
  dueDate: string | null;
  billTotal: number;
  status: BillStatus;
  paidFrom: string;
  lines: number;
  openLines: number;
}

export async function listBills(p: { from: Date; to: Date }): Promise<BillListRow[]> {
  const bills = await prisma.vendorBill.findMany({
    where: { billDate: { gte: p.from, lt: p.to } },
    orderBy: [{ billDate: "desc" }, { createdAt: "desc" }],
    select: {
      id: true,
      vendorId: true,
      vendor: { select: { legalName: true, tradeName: true } },
      type: true,
      billNumber: true,
      billDate: true,
      dueDate: true,
      billTotal: true,
      status: true,
      paidFrom: true,
      _count: { select: { lines: true } },
    },
  });
  const open = await prisma.vendorBillLine.groupBy({
    by: ["billId"],
    where: { billId: { in: bills.map((b) => b.id) }, status: { in: ["DISPUTE", "UNMATCHED", "DUPLICATE"] } },
    _count: true,
  });
  const openBy = new Map(open.map((o) => [o.billId, o._count]));
  return bills.map((b) => ({
    id: b.id,
    vendorId: b.vendorId,
    vendorName: b.vendor.tradeName || b.vendor.legalName,
    type: b.type,
    billNumber: b.billNumber,
    billDate: b.billDate.toISOString(),
    dueDate: b.dueDate?.toISOString() ?? null,
    billTotal: b.billTotal.toNumber(),
    status: b.status,
    paidFrom: b.paidFrom,
    lines: b._count.lines,
    openLines: openBy.get(b.id) ?? 0,
  }));
}

export interface BillLineRow {
  id: string;
  lineNo: number;
  awb: string;
  leg: string;
  shipmentId: string | null;
  shipmentNumber: string | null;
  shipmentMode: "INTERNATIONAL" | "DOMESTIC" | null;
  customerName: string | null;
  offPlatform: boolean;
  taxable: number;
  gst: number;
  total: number;
  expectedCost: number | null;
  variance: number | null;
  status: LineStatus;
  resolution: string | null;
  note: string | null;
  resolvedByName: string | null;
}

export interface BillDetail {
  id: string;
  vendorId: string;
  vendorName: string;
  vendorKey: string;
  type: BillType;
  billNumber: string;
  billDate: string;
  periodFrom: string | null;
  periodTo: string | null;
  dueDate: string | null;
  taxableTotal: number;
  gstTotal: number;
  billTotal: number;
  tdsAmount: number;
  paidFrom: string;
  status: BillStatus;
  reader: BillReader;
  readError: string | null;
  checks: BillCheck[];
  file: { url: string; name: string | null } | null;
  notes: string | null;
  createdByName: string | null;
  postedAt: string | null;
  postedByName: string | null;
  voidReason: string | null;
  lines: BillLineRow[];
}

export async function getBillDetail(id: string): Promise<BillDetail | null> {
  const b = await prisma.vendorBill.findUnique({
    where: { id },
    include: {
      vendor: { select: { legalName: true, tradeName: true, key: true } },
      lines: {
        orderBy: { lineNo: "asc" },
        include: { shipment: { select: { shipmentNumber: true, mode: true, org: { select: { name: true } } } } },
      },
    },
  });
  if (!b) return null;
  return {
    id: b.id,
    vendorId: b.vendorId,
    vendorName: b.vendor.tradeName || b.vendor.legalName,
    vendorKey: b.vendor.key,
    type: b.type,
    billNumber: b.billNumber,
    billDate: b.billDate.toISOString(),
    periodFrom: b.periodFrom?.toISOString() ?? null,
    periodTo: b.periodTo?.toISOString() ?? null,
    dueDate: b.dueDate?.toISOString() ?? null,
    taxableTotal: b.taxableTotal.toNumber(),
    gstTotal: b.gstTotal.toNumber(),
    billTotal: b.billTotal.toNumber(),
    tdsAmount: b.tdsAmount.toNumber(),
    paidFrom: b.paidFrom,
    status: b.status,
    reader: b.reader,
    readError: b.readError,
    checks: (b.checks as unknown as BillCheck[] | null) ?? [],
    file: b.fileUrl ? { url: b.fileUrl, name: b.fileName } : null,
    notes: b.notes,
    createdByName: b.createdByName,
    postedAt: b.postedAt?.toISOString() ?? null,
    postedByName: b.postedByName,
    voidReason: b.voidReason,
    lines: b.lines.map((l) => ({
      id: l.id,
      lineNo: l.lineNo,
      awb: l.awb,
      leg: l.leg,
      shipmentId: l.shipmentId,
      shipmentNumber: l.shipment?.shipmentNumber ?? null,
      shipmentMode: l.shipment?.mode ?? null,
      customerName: l.shipment?.org.name ?? null,
      offPlatform: l.importShipmentId != null,
      taxable: l.taxable.toNumber(),
      gst: l.gst.toNumber(),
      total: l.total.toNumber(),
      expectedCost: l.expectedCost?.toNumber() ?? null,
      variance: l.variance?.toNumber() ?? null,
      status: l.status,
      resolution: l.resolution,
      note: l.note,
      resolvedByName: l.resolvedByName,
    })),
  };
}

// ---------------------------------------------------------------------------
// Inbox
// ---------------------------------------------------------------------------

export type InboxItem =
  | {
      kind: "line";
      id: string;
      billId: string;
      billNumber: string;
      vendorName: string;
      awb: string;
      status: LineStatus;
      shipmentNumber: string | null;
      taxable: number;
      expectedCost: number | null;
      variance: number | null;
      since: string;
    }
  | {
      kind: "bill";
      id: string;
      billNumber: string;
      vendorName: string;
      status: BillStatus;
      reason: string;
      since: string;
    }
  | { kind: "wallet"; id: string; vendorId: string; vendorName: string; gap: number; portal: number; app: number; since: string }
  | { kind: "bank"; id: string; accountName: string; unmatched: number; total: number; since: string };

/** A bill still "reading" after this long has stalled. */
const READING_STALE_MS = 15 * 60_000;

export async function getInbox(now: Date = new Date()): Promise<InboxItem[]> {
  const [lines, bills, vendors] = await Promise.all([
    prisma.vendorBillLine.findMany({
      where: {
        status: { in: [VendorBillLineStatus.DISPUTE, VendorBillLineStatus.UNMATCHED, VendorBillLineStatus.DUPLICATE] },
        bill: { status: { not: VendorBillStatus.VOID } },
      },
      orderBy: [{ createdAt: "asc" }, { lineNo: "asc" }],
      take: 500,
      include: {
        bill: { select: { id: true, billNumber: true, vendor: { select: { legalName: true, tradeName: true } } } },
        shipment: { select: { shipmentNumber: true } },
      },
    }),
    prisma.vendorBill.findMany({
      where: { status: { in: [VendorBillStatus.NEEDS_REVIEW, VendorBillStatus.READING] } },
      orderBy: { createdAt: "asc" },
      include: { vendor: { select: { legalName: true, tradeName: true } } },
    }),
    listVendorSummaries(),
  ]);

  const items: InboxItem[] = [];
  for (const b of bills) {
    if (b.status === VendorBillStatus.READING && now.getTime() - b.createdAt.getTime() < READING_STALE_MS) continue;
    const failed = ((b.checks as unknown as BillCheck[] | null) ?? []).filter((c) => !c.ok && c.blocking);
    items.push({
      kind: "bill",
      id: b.id,
      billNumber: b.billNumber,
      vendorName: b.vendor.tradeName || b.vendor.legalName,
      status: b.status,
      reason:
        b.status === VendorBillStatus.READING
          ? "Still reading after 15 minutes. Read it again or paste the lines."
          : b.readError
            ? b.readError
            : failed.length
              ? failed.map((c) => `${c.label}: ${c.detail}`).join("; ")
              : "Checks pass. Post it, or look it over first.",
      since: b.createdAt.toISOString(),
    });
  }
  for (const l of lines) {
    items.push({
      kind: "line",
      id: l.id,
      billId: l.bill.id,
      billNumber: l.bill.billNumber,
      vendorName: l.bill.vendor.tradeName || l.bill.vendor.legalName,
      awb: l.awb,
      status: l.status,
      shipmentNumber: l.shipment?.shipmentNumber ?? null,
      taxable: l.taxable.toNumber(),
      expectedCost: l.expectedCost?.toNumber() ?? null,
      variance: l.variance?.toNumber() ?? null,
      since: l.createdAt.toISOString(),
    });
  }
  for (const v of vendors) {
    const c = v.wallet?.lastCheck;
    if (c && !c.acknowledged && Math.abs(c.gap) > WALLET_GAP_LIMIT_RUPEES) {
      const latest = await prisma.vendorBalanceCheck.findFirst({
        where: { vendorId: v.id },
        orderBy: { checkedAt: "desc" },
        select: { id: true },
      });
      if (latest) {
        items.push({
          kind: "wallet",
          id: latest.id,
          vendorId: v.id,
          vendorName: v.name,
          gap: c.gap,
          portal: c.portalBalance,
          app: c.appBalance,
          since: c.checkedAt,
        });
      }
    }
  }
  // Bank lines nothing matched: one row per account, not one per line, so a
  // fresh statement does not bury everything else.
  const bank = await prisma.bankLine.groupBy({
    by: ["bankAccountId"],
    where: { status: BankLineStatus.UNMATCHED },
    _count: true,
    _sum: { amount: true },
    _min: { date: true },
  });
  if (bank.length) {
    const names = new Map(
      (await prisma.bankAccount.findMany({ where: { id: { in: bank.map((b) => b.bankAccountId) } }, select: { id: true, name: true } })).map((a) => [a.id, a.name]),
    );
    for (const b of bank) {
      items.push({
        kind: "bank",
        id: b.bankAccountId,
        accountName: names.get(b.bankAccountId) ?? "Bank account",
        unmatched: b._count,
        total: b._sum.amount?.toNumber() ?? 0,
        since: (b._min.date ?? new Date()).toISOString(),
      });
    }
  }
  return items;
}

/** Cheap count for the tab badge and the overview. */
export async function inboxCount(): Promise<number> {
  const [lines, bills, bankAccounts] = await Promise.all([
    prisma.vendorBillLine.count({
      where: {
        status: { in: [VendorBillLineStatus.DISPUTE, VendorBillLineStatus.UNMATCHED, VendorBillLineStatus.DUPLICATE] },
        bill: { status: { not: VendorBillStatus.VOID } },
      },
    }),
    prisma.vendorBill.count({ where: { status: VendorBillStatus.NEEDS_REVIEW } }),
    prisma.bankLine.groupBy({ by: ["bankAccountId"], where: { status: BankLineStatus.UNMATCHED }, _count: true }),
  ]);
  const gaps = vendorTotals(await listVendorSummaries()).walletGaps.length;
  return lines + bills + gaps + bankAccounts.length;
}
