/**
 * lib/ledger/customers.server.ts
 *
 * What each customer owes us, what we hold for them, and their statement
 * (docs/adminLedger.md section 9, Customers). Read straight from the money
 * tables; nothing is copied.
 *
 * ── WHO IS A CUSTOMER ───────────────────────────────────────────────────────
 * An org on the platform is one customer, keyed "org:<id>". A billing party
 * raised manual invoices joins its org when it is linked to one, and is its
 * own customer ("party:<id>") when it is not.
 *
 * ── WHAT COUNTS AS OWED ─────────────────────────────────────────────────────
 *   pay at hub bookings   still to collect (lib/wallet/collections.ts collectionDue)
 *   uploaded invoices     UNPAID
 *   manual invoices       ISSUED and unpaid, less credit notes raised against them
 * A wallet balance is the opposite: money we hold that the customer has not
 * spent yet. Collections tools (reminders, statements, limits) are not built
 * yet; these shapes are what they will read.
 *
 * Callers do the requireLedgerAccess() check.
 */

import "server-only";

import { prisma } from "@/utils/db";
import {
  BankLineKind,
  BankLineStatus,
  InvoiceStatus,
  ManualInvoiceDocType,
  ManualInvoiceStatus,
  PaymentCollectionStatus,
  ShipmentInvoiceStatus,
  ShipmentMode,
  ShipmentStatus,
  TaxDocType,
  WalletTxnStatus,
  WalletTxnType,
} from "@/generated/prisma";
import { collectionDue } from "@/lib/wallet/collections";

import { AGING_BUCKETS, LATE_AFTER_DAYS, type AgingKey, type CustomerKind } from "./config";
import { LEDGER_HISTORY_START, ageInDays, financialYearStart, istMonthStart } from "./dates";
import { round2 } from "./money";

export interface CustomerBalanceRow {
  key: string;
  name: string;
  kind: CustomerKind;
  /** Org id for links into the app; null for a billing party with no org. */
  orgId: string | null;
  walletBalance: number;
  owed: number;
  late: number;
  aging: Record<AgingKey, number>;
  oldestOwedDays: number | null;
  billedFy: number;
  receivedFy: number;
  /** COD the courier collected for them, less what we paid out. We owe this. */
  codOwed: number;
}

export interface CustomerBalanceSummary {
  rows: CustomerBalanceRow[];
  totals: {
    owed: number;
    late: number;
    walletHeld: number;
    codOwed: number;
    aging: Record<AgingKey, number>;
    customersOwing: number;
  };
  fyStart: string;
}

function emptyAging(): Record<AgingKey, number> {
  return { d0: 0, d31: 0, d61: 0, d90: 0 };
}

function bucketOf(days: number): AgingKey {
  return AGING_BUCKETS.find((b) => days >= b.min && days <= b.max)?.key ?? "d90";
}

interface OwedItem {
  customerKey: string;
  amount: number;
  since: Date;
}

/** Every open amount owed to us, one item per bill. */
async function loadOwedItems(): Promise<OwedItem[]> {
  const [deferred, uploaded, manual, manualCredits] = await Promise.all([
    prisma.shipment.findMany({
      where: {
        paymentDeferred: true,
        // Not only PENDING and PART_PAID: a deferred booking left at
        // NOT_REQUIRED by mistake still owes us (the collection rows are the
        // truth, per the Shipment model), so it counts here even though the
        // collections queue misses it. Written off means we gave up on it.
        paymentCollectionStatus: {
          notIn: [PaymentCollectionStatus.COLLECTED, PaymentCollectionStatus.WRITTEN_OFF],
        },
        status: { notIn: [ShipmentStatus.CANCELLED, ShipmentStatus.DRAFT, ShipmentStatus.PENDING_PAYMENT] },
      },
      select: {
        orgId: true,
        quotedTotal: true,
        netPayable: true,
        paymentCollectedAmount: true,
        bookedAt: true,
        createdAt: true,
      },
    }),
    prisma.invoice.findMany({
      where: { status: InvoiceStatus.UNPAID, deletedAt: null },
      select: { orgId: true, amount: true, issueDate: true },
    }),
    prisma.manualInvoice.findMany({
      where: {
        status: ManualInvoiceStatus.ISSUED,
        docType: ManualInvoiceDocType.TAX_INVOICE,
        deletedAt: null,
      },
      select: {
        id: true,
        total: true,
        issueDate: true,
        orgId: true,
        billingPartyId: true,
        billingParty: { select: { orgId: true } },
      },
    }),
    prisma.manualInvoice.findMany({
      where: {
        docType: ManualInvoiceDocType.CREDIT_NOTE,
        status: { in: [ManualInvoiceStatus.ISSUED, ManualInvoiceStatus.PAID] },
        deletedAt: null,
        relatedInvoice: { status: ManualInvoiceStatus.ISSUED },
      },
      select: { relatedInvoiceId: true, total: true },
    }),
  ]);

  const creditBy = new Map<string, number>();
  for (const c of manualCredits) {
    if (!c.relatedInvoiceId) continue;
    creditBy.set(c.relatedInvoiceId, (creditBy.get(c.relatedInvoiceId) ?? 0) + c.total.toNumber());
  }

  const items: OwedItem[] = [];
  for (const s of deferred) {
    const due = collectionDue(s) ?? 0;
    const owed = round2(due - s.paymentCollectedAmount.toNumber());
    if (owed > 0) items.push({ customerKey: `org:${s.orgId}`, amount: owed, since: s.bookedAt ?? s.createdAt });
  }
  for (const i of uploaded) {
    items.push({ customerKey: `org:${i.orgId}`, amount: i.amount.toNumber(), since: i.issueDate });
  }
  for (const m of manual) {
    const orgId = m.orgId ?? m.billingParty.orgId;
    const owed = round2(m.total.toNumber() - (creditBy.get(m.id) ?? 0));
    if (owed > 0) {
      items.push({
        customerKey: orgId ? `org:${orgId}` : `party:${m.billingPartyId}`,
        amount: owed,
        since: m.issueDate,
      });
    }
  }
  return items;
}

export async function getCustomerBalances(now: Date = new Date()): Promise<CustomerBalanceSummary> {
  const fy = financialYearStart(now);

  const [
    owedItems,
    orgs,
    parties,
    wallets,
    walletIn,
    collections,
    bookingInvoices,
    uploadedBilled,
    uploadedPaid,
    manualBilled,
    manualPaid,
  ] = await Promise.all([
    loadOwedItems(),
    prisma.org.findMany({ select: { id: true, name: true, isBusinessAssociate: true } }),
    prisma.billingParty.findMany({
      where: { orgId: null, deletedAt: null },
      select: { id: true, legalName: true },
    }),
    prisma.wallet.findMany({ select: { id: true, orgId: true, balance: true } }),
    prisma.walletTransaction.groupBy({
      by: ["walletId"],
      where: {
        status: WalletTxnStatus.SUCCESS,
        createdAt: { gte: fy },
        OR: [{ type: WalletTxnType.TOP_UP }, { type: WalletTxnType.MANUAL_CREDIT, customerPayment: true }],
      },
      _sum: { amount: true },
    }),
    prisma.paymentCollection.findMany({
      where: { reversedAt: null, collectedAt: { gte: fy } },
      select: { amount: true, shipment: { select: { orgId: true } } },
    }),
    prisma.shipmentInvoice.groupBy({
      by: ["orgId"],
      where: {
        docType: TaxDocType.TAX_INVOICE,
        status: { not: ShipmentInvoiceStatus.CANCELLED },
        issueDate: { gte: fy },
      },
      _sum: { total: true },
    }),
    prisma.invoice.groupBy({
      by: ["orgId"],
      where: { status: { not: InvoiceStatus.CANCELLED }, deletedAt: null, issueDate: { gte: fy } },
      _sum: { amount: true },
    }),
    prisma.invoice.groupBy({
      by: ["orgId"],
      where: { status: InvoiceStatus.PAID, deletedAt: null, paidAt: { gte: fy } },
      _sum: { amount: true },
    }),
    prisma.manualInvoice.findMany({
      where: {
        status: { in: [ManualInvoiceStatus.ISSUED, ManualInvoiceStatus.PAID] },
        deletedAt: null,
        issueDate: { gte: fy },
      },
      select: {
        total: true,
        docType: true,
        orgId: true,
        billingPartyId: true,
        billingParty: { select: { orgId: true } },
      },
    }),
    prisma.manualInvoice.findMany({
      where: {
        status: ManualInvoiceStatus.PAID,
        docType: ManualInvoiceDocType.TAX_INVOICE,
        deletedAt: null,
        paidAt: { gte: fy },
      },
      select: {
        total: true,
        orgId: true,
        billingPartyId: true,
        billingParty: { select: { orgId: true } },
      },
    }),
  ]);

  const rows = new Map<string, CustomerBalanceRow>();
  const blank = (key: string, name: string, kind: CustomerKind, orgId: string | null): CustomerBalanceRow => ({
    key,
    name,
    kind,
    orgId,
    walletBalance: 0,
    owed: 0,
    late: 0,
    aging: emptyAging(),
    oldestOwedDays: null,
    billedFy: 0,
    receivedFy: 0,
    codOwed: 0,
  });
  for (const o of orgs) {
    rows.set(`org:${o.id}`, blank(`org:${o.id}`, o.name, o.isBusinessAssociate ? "BA" : "STANDARD", o.id));
  }
  for (const p of parties) {
    rows.set(`party:${p.id}`, blank(`party:${p.id}`, p.legalName, "BILLING_ONLY", null));
  }
  const row = (key: string) => rows.get(key);
  const partyKey = (m: { orgId: string | null; billingPartyId: string; billingParty: { orgId: string | null } }) => {
    const orgId = m.orgId ?? m.billingParty.orgId;
    return orgId ? `org:${orgId}` : `party:${m.billingPartyId}`;
  };

  const walletOrg = new Map(wallets.map((w) => [w.id, w.orgId]));
  for (const w of wallets) {
    const r = row(`org:${w.orgId}`);
    if (r) r.walletBalance = round2(w.balance.toNumber());
  }

  for (const item of owedItems) {
    const r = row(item.customerKey);
    if (!r) continue;
    const days = ageInDays(item.since, now);
    r.owed += item.amount;
    r.aging[bucketOf(days)] += item.amount;
    if (days > LATE_AFTER_DAYS) r.late += item.amount;
    r.oldestOwedDays = Math.max(r.oldestOwedDays ?? 0, days);
  }

  for (const t of walletIn) {
    const orgId = walletOrg.get(t.walletId);
    const r = orgId ? row(`org:${orgId}`) : undefined;
    if (r) r.receivedFy += t._sum.amount?.toNumber() ?? 0;
  }
  for (const c of collections) {
    const r = row(`org:${c.shipment.orgId}`);
    if (r) r.receivedFy += c.amount.toNumber();
  }
  for (const b of bookingInvoices) {
    const r = row(`org:${b.orgId}`);
    if (r) r.billedFy += b._sum.total?.toNumber() ?? 0;
  }
  for (const b of uploadedBilled) {
    const r = row(`org:${b.orgId}`);
    if (r) r.billedFy += b._sum.amount?.toNumber() ?? 0;
  }
  for (const b of uploadedPaid) {
    const r = row(`org:${b.orgId}`);
    if (r) r.receivedFy += b._sum.amount?.toNumber() ?? 0;
  }
  for (const m of manualBilled) {
    const r = row(partyKey(m));
    if (!r) continue;
    const sign = m.docType === ManualInvoiceDocType.CREDIT_NOTE ? -1 : 1;
    r.billedFy += sign * m.total.toNumber();
  }
  for (const m of manualPaid) {
    const r = row(partyKey(m));
    if (r) r.receivedFy += m.total.toNumber();
  }

  // COD collected for each customer, less what we paid them (bank lines).
  const [codShip, codPaid] = await Promise.all([
    prisma.shipment.groupBy({
      by: ["orgId"],
      where: {
        mode: ShipmentMode.DOMESTIC,
        codEnabled: true,
        status: ShipmentStatus.DELIVERED,
        bookedAt: { gte: istMonthStart(LEDGER_HISTORY_START) },
      },
      _sum: { codAmount: true },
    }),
    prisma.bankLine.groupBy({
      by: ["partyId"],
      where: { kind: BankLineKind.COD_PAYOUT, status: { not: BankLineStatus.IGNORED }, partyId: { not: null } },
      _sum: { amount: true },
    }),
  ]);
  for (const c of codShip) {
    const r = row(`org:${c.orgId}`);
    if (r) r.codOwed += c._sum.codAmount?.toNumber() ?? 0;
  }
  for (const c of codPaid) {
    const r = c.partyId ? row(`org:${c.partyId}`) : undefined;
    if (r) r.codOwed -= Math.abs(c._sum.amount?.toNumber() ?? 0);
  }

  // Only customers with something to show: a balance, a bill or a payment.
  const list = [...rows.values()]
    .map((r) => ({
      ...r,
      owed: round2(r.owed),
      late: round2(r.late),
      billedFy: round2(r.billedFy),
      receivedFy: round2(r.receivedFy),
      codOwed: round2(r.codOwed),
      aging: {
        d0: round2(r.aging.d0),
        d31: round2(r.aging.d31),
        d61: round2(r.aging.d61),
        d90: round2(r.aging.d90),
      },
    }))
    .filter((r) => r.owed !== 0 || r.walletBalance !== 0 || r.billedFy !== 0 || r.receivedFy !== 0 || r.codOwed !== 0)
    .sort((a, b) => b.owed - a.owed || b.billedFy - a.billedFy);

  const aging = emptyAging();
  for (const r of list) for (const k of Object.keys(aging) as AgingKey[]) aging[k] += r.aging[k];

  return {
    rows: list,
    totals: {
      owed: round2(list.reduce((s, r) => s + r.owed, 0)),
      late: round2(list.reduce((s, r) => s + r.late, 0)),
      walletHeld: round2(list.reduce((s, r) => s + Math.max(0, r.walletBalance), 0)),
      codOwed: round2(list.reduce((s, r) => s + Math.max(0, r.codOwed), 0)),
      aging: {
        d0: round2(aging.d0),
        d31: round2(aging.d31),
        d61: round2(aging.d61),
        d90: round2(aging.d90),
      },
      customersOwing: list.filter((r) => r.owed > 0).length,
    },
    fyStart: fy.toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Statement
// ---------------------------------------------------------------------------

export interface StatementLine {
  id: string;
  date: string; // ISO
  description: string;
  reference: string | null;
  /** We billed them, or took money out: raises what they owe. */
  debit: number;
  /** They paid, or we credited them: lowers what they owe. */
  credit: number;
  /** Running credit minus debit after this line. Positive = we hold their money. */
  balance: number;
  href: string | null;
}

export interface CustomerStatement {
  key: string;
  name: string;
  kind: CustomerKind;
  orgId: string | null;
  lines: StatementLine[];
  closing: number;
  /** Wallet txns whose direction could not be told (legacy ADJUSTMENT). */
  skipped: number;
}

const WALLET_LABEL: Record<WalletTxnType, string> = {
  TOP_UP: "Wallet top-up",
  SHIPMENT_DEBIT: "Booking paid from wallet",
  REFUND: "Refund to wallet",
  ADJUSTMENT: "Adjustment",
  MANUAL_CREDIT: "Money added by hand",
  MANUAL_DEBIT: "Money taken out by hand",
};

/** Newest first, with the running balance worked oldest first. */
export async function getCustomerStatement(key: string): Promise<CustomerStatement | null> {
  const [kind, id] = key.split(":");
  if (!id || (kind !== "org" && kind !== "party")) return null;

  type Raw = Omit<StatementLine, "balance"> & { sortAt: number };
  const raw: Raw[] = [];
  let skipped = 0;

  const manualWhere =
    kind === "org"
      ? { OR: [{ orgId: id }, { billingParty: { orgId: id } }] }
      : { billingPartyId: id, orgId: null };

  let name: string;
  let customerKind: CustomerKind;
  let orgId: string | null = null;

  if (kind === "org") {
    const org = await prisma.org.findUnique({
      where: { id },
      select: { id: true, name: true, isBusinessAssociate: true, wallet: { select: { id: true } } },
    });
    if (!org) return null;
    name = org.name;
    customerKind = org.isBusinessAssociate ? "BA" : "STANDARD";
    orgId = org.id;

    const [txns, deferred, collections, uploaded] = await Promise.all([
      org.wallet
        ? prisma.walletTransaction.findMany({
            where: { walletId: org.wallet.id, status: WalletTxnStatus.SUCCESS },
            select: {
              id: true,
              type: true,
              amount: true,
              balanceAfter: true,
              createdAt: true,
              notes: true,
              customerPayment: true,
              shipment: { select: { id: true, shipmentNumber: true } },
            },
            orderBy: { createdAt: "asc" },
          })
        : Promise.resolve([]),
      prisma.shipment.findMany({
        where: {
          orgId: id,
          paymentDeferred: true,
          bookedAt: { not: null },
          status: { notIn: [ShipmentStatus.CANCELLED, ShipmentStatus.DRAFT, ShipmentStatus.PENDING_PAYMENT] },
        },
        select: {
          id: true,
          shipmentNumber: true,
          bookedAt: true,
          quotedTotal: true,
          netPayable: true,
          paymentCollectionStatus: true,
          paymentCollectedAmount: true,
        },
      }),
      prisma.paymentCollection.findMany({
        where: { reversedAt: null, shipment: { orgId: id } },
        select: {
          id: true,
          amount: true,
          method: true,
          reference: true,
          collectedAt: true,
          shipment: { select: { id: true, shipmentNumber: true } },
        },
      }),
      prisma.invoice.findMany({
        where: { orgId: id, deletedAt: null, status: { not: InvoiceStatus.CANCELLED } },
        select: { id: true, invoiceNumber: true, amount: true, issueDate: true, status: true, paidAt: true },
      }),
    ]);

    // A legacy ADJUSTMENT does not say which way it went; the running balance
    // the wallet stamped on it does.
    let prev = 0;
    for (const t of txns) {
      const amt = t.amount.toNumber();
      const after = t.balanceAfter?.toNumber();
      let dir: "in" | "out" | null =
        t.type === WalletTxnType.TOP_UP || t.type === WalletTxnType.REFUND || t.type === WalletTxnType.MANUAL_CREDIT
          ? "in"
          : t.type === WalletTxnType.SHIPMENT_DEBIT || t.type === WalletTxnType.MANUAL_DEBIT
            ? "out"
            : null;
      if (dir === null && after != null) {
        dir = Math.abs(prev + amt - after) < 0.01 ? "in" : Math.abs(prev - amt - after) < 0.01 ? "out" : null;
      }
      if (after != null) prev = after;
      if (dir === null) {
        skipped += 1;
        continue;
      }
      raw.push({
        id: `w:${t.id}`,
        date: t.createdAt.toISOString(),
        sortAt: t.createdAt.getTime(),
        description:
          t.type === WalletTxnType.MANUAL_CREDIT && t.customerPayment
            ? "Customer payment added to wallet"
            : WALLET_LABEL[t.type],
        reference: t.shipment?.shipmentNumber ?? t.notes ?? null,
        debit: dir === "out" ? amt : 0,
        credit: dir === "in" ? amt : 0,
        href: t.shipment ? `/arena-dashboard/bookings/${t.shipment.id}` : null,
      });
    }

    for (const s of deferred) {
      const due = collectionDue(s) ?? 0;
      raw.push({
        id: `d:${s.id}`,
        date: s.bookedAt!.toISOString(),
        sortAt: s.bookedAt!.getTime(),
        description:
          s.paymentCollectionStatus === PaymentCollectionStatus.NOT_REQUIRED
            ? "Booking, pay at hub (missing from the collections queue)"
            : "Booking, pay at hub",
        reference: s.shipmentNumber,
        debit: due,
        credit: 0,
        href: `/arena-dashboard/bookings/${s.id}`,
      });
      const left = round2(due - s.paymentCollectedAmount.toNumber());
      if (s.paymentCollectionStatus === PaymentCollectionStatus.WRITTEN_OFF && left > 0) {
        raw.push({
          id: `dw:${s.id}`,
          date: s.bookedAt!.toISOString(),
          sortAt: s.bookedAt!.getTime() + 1,
          description: "Written off (date not recorded)",
          reference: s.shipmentNumber,
          debit: 0,
          credit: left,
          href: `/arena-dashboard/bookings/${s.id}`,
        });
      }
    }
    for (const c of collections) {
      raw.push({
        id: `c:${c.id}`,
        date: c.collectedAt.toISOString(),
        sortAt: c.collectedAt.getTime(),
        description: `Payment collected (${c.method.toLowerCase().replace("_", " ")})`,
        reference: c.reference ?? c.shipment.shipmentNumber,
        debit: 0,
        credit: c.amount.toNumber(),
        href: `/arena-dashboard/bookings/${c.shipment.id}`,
      });
    }
    for (const i of uploaded) {
      raw.push({
        id: `i:${i.id}`,
        date: i.issueDate.toISOString(),
        sortAt: i.issueDate.getTime(),
        description: "Uploaded invoice",
        reference: i.invoiceNumber,
        debit: i.amount.toNumber(),
        credit: 0,
        href: "/arena-dashboard/invoices",
      });
      if (i.status === InvoiceStatus.PAID && i.paidAt) {
        raw.push({
          id: `ip:${i.id}`,
          date: i.paidAt.toISOString(),
          sortAt: i.paidAt.getTime(),
          description: "Uploaded invoice marked paid",
          reference: i.invoiceNumber,
          debit: 0,
          credit: i.amount.toNumber(),
          href: "/arena-dashboard/invoices",
        });
      }
    }
    // COD collected for them is money we hold and must pass on; a payout
    // settles it. Delivered date is the status change to DELIVERED.
    const [codShipments, codPayouts] = await Promise.all([
      prisma.shipment.findMany({
        where: {
          orgId: id,
          mode: ShipmentMode.DOMESTIC,
          codEnabled: true,
          status: ShipmentStatus.DELIVERED,
          bookedAt: { gte: istMonthStart(LEDGER_HISTORY_START) },
        },
        select: {
          id: true,
          shipmentNumber: true,
          codAmount: true,
          bookedAt: true,
          statusHistory: { where: { toStatus: ShipmentStatus.DELIVERED }, select: { createdAt: true }, take: 1, orderBy: { createdAt: "desc" } },
        },
      }),
      prisma.bankLine.findMany({
        where: { kind: BankLineKind.COD_PAYOUT, partyId: id, status: { not: BankLineStatus.IGNORED } },
        select: { id: true, date: true, amount: true, reference: true, description: true },
      }),
    ]);
    for (const c of codShipments) {
      const at = c.statusHistory[0]?.createdAt ?? c.bookedAt!;
      raw.push({
        id: `cod:${c.id}`,
        date: at.toISOString(),
        sortAt: at.getTime(),
        description: "COD collected for you",
        reference: c.shipmentNumber,
        debit: 0,
        credit: c.codAmount?.toNumber() ?? 0,
        href: `/arena-dashboard/domestic-bookings/${c.id}`,
      });
    }
    for (const p of codPayouts) {
      raw.push({
        id: `codp:${p.id}`,
        date: p.date.toISOString(),
        sortAt: p.date.getTime(),
        description: "COD paid out to you",
        reference: p.reference ?? p.description.slice(0, 40),
        debit: Math.abs(p.amount.toNumber()),
        credit: 0,
        href: null,
      });
    }
  } else {
    const party = await prisma.billingParty.findUnique({
      where: { id },
      select: { legalName: true, orgId: true },
    });
    if (!party || party.orgId) return null;
    name = party.legalName;
    customerKind = "BILLING_ONLY";
  }

  const manual = await prisma.manualInvoice.findMany({
    where: {
      ...manualWhere,
      deletedAt: null,
      invoiceNumber: { not: null },
      status: { in: [ManualInvoiceStatus.ISSUED, ManualInvoiceStatus.PAID] },
    },
    select: { id: true, invoiceNumber: true, docType: true, total: true, issueDate: true, status: true, paidAt: true },
  });
  for (const m of manual) {
    const amt = m.total.toNumber();
    const credit = m.docType === ManualInvoiceDocType.CREDIT_NOTE;
    raw.push({
      id: `m:${m.id}`,
      date: m.issueDate.toISOString(),
      sortAt: m.issueDate.getTime(),
      description: credit ? "Credit note" : "Manual invoice",
      reference: m.invoiceNumber,
      debit: credit ? 0 : amt,
      credit: credit ? amt : 0,
      href: `/arena-dashboard/invoices/manual/${m.id}`,
    });
    if (!credit && m.status === ManualInvoiceStatus.PAID && m.paidAt) {
      raw.push({
        id: `mp:${m.id}`,
        date: m.paidAt.toISOString(),
        sortAt: m.paidAt.getTime(),
        description: "Manual invoice paid",
        reference: m.invoiceNumber,
        debit: 0,
        credit: amt,
        href: `/arena-dashboard/invoices/manual/${m.id}`,
      });
    }
  }

  raw.sort((a, b) => a.sortAt - b.sortAt);
  let balance = 0;
  const lines: StatementLine[] = raw.map((l) => {
    balance = round2(balance + l.credit - l.debit);
    return {
      id: l.id,
      date: l.date,
      description: l.description,
      reference: l.reference,
      debit: round2(l.debit),
      credit: round2(l.credit),
      balance,
      href: l.href,
    };
  });

  return { key, name, kind: customerKind, orgId, lines: lines.reverse(), closing: balance, skipped };
}
