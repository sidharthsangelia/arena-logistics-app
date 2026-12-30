/**
 * lib/ledger/bank/bank.server.ts
 *
 * Bank and cash (docs/adminLedger.md section 8): statement import, matching,
 * learned rules, and the positions the overview shows (bank balances, cash in
 * hand, Razorpay money on the way, COD on the way and owed to customers).
 *
 * Callers do requireLedgerAccess(). Every write is audited.
 */

import "server-only";

import { cache } from "react";
import ExcelJS from "exceljs";

import { prisma } from "@/utils/db";
import {
  BankAccountKind,
  BankLineKind,
  BankLineStatus,
  InvoiceStatus,
  ManualInvoiceStatus,
  PaymentCollectionMethod,
  Prisma,
  ShipmentMode,
  ShipmentStatus,
  VendorPaymentMethod,
  VendorWalletTxnType,
  WalletTxnStatus,
  WalletTxnType,
} from "@/generated/prisma";
import { hashFile, readCell } from "@/lib/invoices/import/parse";

import { audit } from "../audit.server";
import { LEDGER_HISTORY_START, istDayKey, istDayStart, istMonthStart } from "../dates";
import { round2 } from "../money";
import {
  autoMatchAll,
  candidatesFor,
  findRule,
  type LineKind,
  type MatchCandidate,
} from "./match";
import {
  dedupeKeys,
  findHeader,
  guessMapping,
  parseStatement,
  type Cell,
  type ColumnMapping,
} from "./statement";

type Tx = Prisma.TransactionClient;
type Actor = { userId: string | null; userName: string | null };

export class BankInputError extends Error {
  constructor(
    message: string,
    public readonly headers: string[] | null = null,
  ) {
    super(message);
    this.name = "LedgerInputError";
  }
}

// ---------------------------------------------------------------------------
// Reading a statement file
// ---------------------------------------------------------------------------

const MAX_STATEMENT_BYTES = 10 * 1024 * 1024;

async function readGrid(bytes: Uint8Array, fileName: string): Promise<Cell[][]> {
  if (bytes.byteLength === 0) throw new BankInputError("The file is empty.");
  if (bytes.byteLength > MAX_STATEMENT_BYTES) throw new BankInputError("The file is over 10 MB. Download a shorter period.");
  const wb = new ExcelJS.Workbook();
  const lower = fileName.toLowerCase();
  try {
    if (lower.endsWith(".csv") || lower.endsWith(".txt")) {
      const { Readable } = await import("node:stream");
      await wb.csv.read(Readable.from(Buffer.from(bytes)));
    } else if (lower.endsWith(".xlsx")) {
      await wb.xlsx.load(Buffer.from(bytes) as unknown as ArrayBuffer);
    } else if (lower.endsWith(".xls")) {
      throw new BankInputError("Old .xls files cannot be read. Open it in Excel and save as .xlsx, or download the CSV instead.");
    } else {
      throw new BankInputError("Upload the statement as .xlsx or .csv. A PDF statement cannot be read yet.");
    }
  } catch (error) {
    if (error instanceof BankInputError) throw error;
    throw new BankInputError("That file could not be read as a spreadsheet. Save it as .xlsx and try again.");
  }
  const ws = wb.worksheets.filter((w) => w.state !== "hidden").sort((a, b) => b.rowCount - a.rowCount)[0];
  if (!ws) throw new BankInputError("The file has no sheet.");
  const grid: Cell[][] = [];
  for (let r = 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const cells: Cell[] = [];
    for (let c = 1; c <= Math.max(ws.columnCount, row.cellCount); c++) cells.push(readCell(row.getCell(c)).value);
    grid.push(cells);
  }
  return grid;
}

function isMapping(v: unknown): v is ColumnMapping {
  const m = v as ColumnMapping | null;
  return Boolean(m && typeof m.date === "string" && typeof m.description === "string");
}

// ---------------------------------------------------------------------------
// Candidates: everything a bank line could be settling
// ---------------------------------------------------------------------------

const refsIn = (s: string | null | undefined) => (s ? s.match(/[A-Z0-9]{6,}/gi) ?? [] : []);

async function buildCandidates(tx: Tx, from: Date, to: Date): Promise<MatchCandidate[]> {
  const pad = 10 * 86_400_000;
  const a = new Date(from.getTime() - pad);
  const b = new Date(to.getTime() + pad);
  const [taken, settlements, walletPays, collections, manual, uploaded, vendorPays, recharges] = await Promise.all([
    tx.bankLine.findMany({ where: { matchId: { not: null } }, select: { kind: true, matchId: true } }),
    tx.razorpaySettlement.findMany({ where: { settledAt: { gte: a, lt: b } } }),
    tx.walletTransaction.findMany({
      where: {
        type: WalletTxnType.MANUAL_CREDIT,
        customerPayment: true,
        status: WalletTxnStatus.SUCCESS,
        createdAt: { gte: a, lt: b },
      },
      select: { id: true, amount: true, createdAt: true, notes: true, wallet: { select: { org: { select: { name: true } } } } },
    }),
    tx.paymentCollection.findMany({
      where: { reversedAt: null, method: { not: PaymentCollectionMethod.CASH }, collectedAt: { gte: a, lt: b } },
      select: { id: true, amount: true, collectedAt: true, reference: true, shipment: { select: { shipmentNumber: true, org: { select: { name: true } } } } },
    }),
    tx.manualInvoice.findMany({
      where: { status: ManualInvoiceStatus.PAID, paidAt: { gte: a, lt: b }, deletedAt: null },
      select: { id: true, total: true, paidAt: true, invoiceNumber: true, billingParty: { select: { legalName: true } } },
    }),
    tx.invoice.findMany({
      where: { status: InvoiceStatus.PAID, paidAt: { gte: a, lt: b }, deletedAt: null },
      select: { id: true, amount: true, paidAt: true, invoiceNumber: true, org: { select: { name: true } } },
    }),
    tx.vendorPayment.findMany({
      where: { reversedAt: null, paidAt: { gte: a, lt: b } },
      select: { id: true, amount: true, paidAt: true, reference: true, vendor: { select: { legalName: true, tradeName: true } } },
    }),
    tx.vendorWalletTxn.findMany({
      where: { reversedAt: null, type: VendorWalletTxnType.RECHARGE, date: { gte: a, lt: b } },
      select: { id: true, amount: true, date: true, reference: true, vendor: { select: { legalName: true, tradeName: true } } },
    }),
  ]);
  const used = new Set(taken.map((t) => `${t.kind}:${t.matchId}`));
  const out: MatchCandidate[] = [];
  const push = (c: MatchCandidate) => {
    if (!used.has(`${c.kind}:${c.id}`)) out.push(c);
  };
  for (const s of settlements) {
    if (!s.settledAt) continue;
    push({ kind: "RAZORPAY_SETTLEMENT", id: s.id, amount: s.amount.toNumber(), day: istDayKey(s.settledAt), references: [s.utr ?? "", s.id], label: `Razorpay ${s.id}` });
  }
  for (const w of walletPays) {
    push({ kind: "CUSTOMER_WALLET_PAYMENT", id: w.id, amount: w.amount.toNumber(), day: istDayKey(w.createdAt), references: refsIn(w.notes), label: `${w.wallet.org.name}: wallet credit` });
  }
  for (const c of collections) {
    push({ kind: "PAYMENT_COLLECTION", id: c.id, amount: c.amount.toNumber(), day: istDayKey(c.collectedAt), references: [c.reference ?? ""], label: `${c.shipment.org.name}: ${c.shipment.shipmentNumber}` });
  }
  for (const m of manual) {
    push({ kind: "MANUAL_INVOICE_PAYMENT", id: m.id, amount: m.total.toNumber(), day: istDayKey(m.paidAt!), references: [m.invoiceNumber ?? ""], label: `${m.billingParty.legalName}: ${m.invoiceNumber}` });
  }
  for (const i of uploaded) {
    push({ kind: "UPLOADED_INVOICE_PAYMENT", id: i.id, amount: i.amount.toNumber(), day: istDayKey(i.paidAt!), references: [i.invoiceNumber], label: `${i.org.name}: ${i.invoiceNumber}` });
  }
  for (const p of vendorPays) {
    push({ kind: "VENDOR_PAYMENT", id: p.id, amount: -p.amount.toNumber(), day: istDayKey(p.paidAt), references: [p.reference ?? ""], label: `${p.vendor.tradeName || p.vendor.legalName}: payment` });
  }
  for (const r of recharges) {
    push({ kind: "VENDOR_RECHARGE", id: r.id, amount: -r.amount.toNumber(), day: istDayKey(r.date), references: [r.reference ?? ""], label: `${r.vendor.tradeName || r.vendor.legalName}: wallet top-up` });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Rules that create the vendor record from the line
// ---------------------------------------------------------------------------

async function createFromLine(
  tx: Tx,
  line: { id: string; date: Date; amount: Prisma.Decimal; reference: string | null; description: string },
  kind: "VENDOR_PAYMENT" | "VENDOR_RECHARGE",
  vendorId: string,
  actor: Actor,
): Promise<string> {
  const amount = Math.abs(line.amount.toNumber());
  const reference = (line.reference || line.description).slice(0, 120);
  if (kind === "VENDOR_PAYMENT") {
    const row = await tx.vendorPayment.create({
      data: {
        vendorId,
        amount,
        paidAt: line.date,
        method: VendorPaymentMethod.BANK_TRANSFER,
        reference,
        note: "From the bank statement",
        createdById: actor.userId,
        createdByName: actor.userName,
      },
    });
    await audit(tx, { entity: "VendorPayment", entityId: row.id, action: "create-from-bank", after: { bankLineId: line.id }, ...actor });
    return row.id;
  }
  const row = await tx.vendorWalletTxn.create({
    data: {
      vendorId,
      type: VendorWalletTxnType.RECHARGE,
      amount,
      date: line.date,
      method: VendorPaymentMethod.BANK_TRANSFER,
      reference,
      note: "From the bank statement",
      createdById: actor.userId,
      createdByName: actor.userName,
    },
  });
  await audit(tx, { entity: "VendorWalletTxn", entityId: row.id, action: "create-from-bank", after: { bankLineId: line.id }, ...actor });
  return row.id;
}

/** Match every unmatched line in the account against records, then rules. */
export async function autoMatchAccount(accountId: string, actor: Actor): Promise<number> {
  return prisma.$transaction(
    async (tx) => {
      const lines = await tx.bankLine.findMany({
        where: { bankAccountId: accountId, status: BankLineStatus.UNMATCHED },
        orderBy: { date: "asc" },
      });
      if (lines.length === 0) return 0;
      const cands = await buildCandidates(tx, lines[0].date, lines[lines.length - 1].date);
      const forMatch = lines.map((l) => ({
        day: istDayKey(l.date),
        amount: l.amount.toNumber(),
        description: l.description,
        reference: l.reference,
      }));
      const picks = autoMatchAll(forMatch, cands);
      const rules = await tx.bankMatchRule.findMany({ where: { active: true } });
      const now = new Date();
      let matched = 0;

      for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        const pick = picks[i];
        if (pick) {
          await tx.bankLine.update({
            where: { id: l.id },
            data: { status: BankLineStatus.AUTO_MATCHED, kind: pick.kind as BankLineKind, matchId: pick.id, matchedAt: now, matchedByName: "Automatic" },
          });
          matched += 1;
          continue;
        }
        const rule = findRule({ ...forMatch[i], bankAccountId: accountId }, rules);
        if (!rule) continue;
        let matchId: string | null = null;
        if ((rule.kind === "VENDOR_PAYMENT" || rule.kind === "VENDOR_RECHARGE") && rule.partyId) {
          matchId = await createFromLine(tx, l, rule.kind, rule.partyId, { userId: null, userName: "Bank rule" });
        } else if (rule.kind === "VENDOR_PAYMENT" || rule.kind === "VENDOR_RECHARGE") {
          continue; // a vendor rule with no vendor cannot settle anything
        }
        await tx.bankLine.update({
          where: { id: l.id },
          data: {
            status: BankLineStatus.AUTO_MATCHED,
            kind: rule.kind,
            matchId,
            partyId: rule.partyId,
            note: rule.note,
            ruleId: rule.id,
            matchedAt: now,
            matchedByName: "Bank rule",
          },
        });
        await tx.bankMatchRule.update({ where: { id: rule.id }, data: { hits: { increment: 1 } } });
        matched += 1;
      }
      await audit(tx, { entity: "BankAccount", entityId: accountId, action: "auto-match", after: { lines: lines.length, matched }, ...actor });
      return matched;
    },
    { timeout: 60_000 },
  );
}

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

export interface ImportResult {
  importId: string;
  rowsRead: number;
  rowsNew: number;
  rowsMatched: number;
  warnings: string[];
  balanceCheck: { statement: number; ledger: number } | null;
}

export async function importStatement(p: {
  accountId: string;
  bytes: Uint8Array;
  fileName: string;
  mapping: ColumnMapping | null;
  stored: { url: string; key: string } | null;
  actor: Actor;
}): Promise<ImportResult> {
  const account = await prisma.bankAccount.findUniqueOrThrow({ where: { id: p.accountId } });
  if (account.kind !== BankAccountKind.BANK) throw new BankInputError("Statements go on a bank account, not cash.");
  const fileHash = hashFile(p.bytes);
  const seen = await prisma.bankStatementImport.findUnique({
    where: { bankAccountId_fileHash: { bankAccountId: account.id, fileHash } },
    select: { id: true },
  });
  if (seen) throw new BankInputError("This exact file was uploaded before. Nothing new to add.");

  const grid = await readGrid(p.bytes, p.fileName);
  const header = findHeader(grid);
  if (!header) throw new BankInputError("No header row was found. The statement needs a Date, a Narration and amount columns.");
  const saved = isMapping(account.columnMapping) ? account.columnMapping : null;
  const usable = (m: ColumnMapping | null) => (m && header.headers.includes(m.date) && header.headers.includes(m.description) ? m : null);
  const mapping = usable(p.mapping) ?? usable(saved) ?? guessMapping(header.headers);
  if (!mapping) throw new BankInputError("Pick which columns hold the date, the narration and the amounts.", header.headers.filter(Boolean));

  const { lines, errors } = parseStatement(grid, header.row, header.headers, mapping);
  if (lines.length === 0) throw new BankInputError("No transactions were found with these columns.", header.headers.filter(Boolean));
  const keys = dedupeKeys(lines);
  const existing = new Set(
    (
      await prisma.bankLine.findMany({
        where: { bankAccountId: account.id, dedupeKey: { in: keys } },
        select: { dedupeKey: true },
      })
    ).map((r) => r.dedupeKey),
  );
  const opening = account.openingDate.getTime();
  const fresh = lines
    .map((l, i) => ({ l, key: keys[i] }))
    .filter(({ l, key }) => !existing.has(key) && istDayStart(l.day).getTime() >= opening);

  const days = lines.map((l) => l.day).sort();
  const imp = await prisma.$transaction(async (tx) => {
    const row = await tx.bankStatementImport.create({
      data: {
        bankAccountId: account.id,
        fileName: p.fileName,
        fileHash,
        fileUrl: p.stored?.url ?? null,
        fileKey: p.stored?.key ?? null,
        fromDate: istDayStart(days[0]),
        toDate: istDayStart(days[days.length - 1]),
        rowsRead: lines.length,
        rowsNew: fresh.length,
        createdByName: p.actor.userName,
      },
    });
    await tx.bankLine.createMany({
      data: fresh.map(({ l, key }) => ({
        bankAccountId: account.id,
        importId: row.id,
        date: istDayStart(l.day),
        description: l.description.slice(0, 500),
        reference: l.reference?.slice(0, 120) ?? null,
        amount: l.amount,
        balance: l.balance,
        dedupeKey: key,
      })),
      skipDuplicates: true,
    });
    await tx.bankAccount.update({ where: { id: account.id }, data: { columnMapping: mapping as unknown as Prisma.InputJsonValue } });
    await audit(tx, { entity: "BankStatementImport", entityId: row.id, action: "create", after: { rows: lines.length, fresh: fresh.length }, ...p.actor });
    return row;
  });

  const matched = await autoMatchAccount(account.id, p.actor);
  await prisma.bankStatementImport.update({ where: { id: imp.id }, data: { rowsMatched: matched } });

  // The statement's last printed balance against the ledger's: a gap means a
  // missing statement or a wrong opening balance.
  const lastWithBalance = [...lines].reverse().find((l) => l.balance != null);
  let balanceCheck: ImportResult["balanceCheck"] = null;
  if (lastWithBalance) {
    const sum = await prisma.bankLine.aggregate({
      where: { bankAccountId: account.id, date: { gte: account.openingDate, lte: istDayStart(lastWithBalance.day) } },
      _sum: { amount: true },
    });
    balanceCheck = {
      statement: lastWithBalance.balance!,
      ledger: round2(account.openingBalance.toNumber() + (sum._sum.amount?.toNumber() ?? 0)),
    };
  }
  return { importId: imp.id, rowsRead: lines.length, rowsNew: fresh.length, rowsMatched: matched, warnings: errors, balanceCheck };
}

// ---------------------------------------------------------------------------
// One line by hand
// ---------------------------------------------------------------------------

export type LineDecision =
  | { kind: LineKind; matchId: string }
  | { kind: "CASH_DEPOSIT" | "BANK_CHARGES" | "TRANSFER" | "OTHER" | "COD_REMITTANCE" | "COD_PAYOUT"; partyId?: string | null; note?: string | null }
  | { create: "VENDOR_PAYMENT" | "VENDOR_RECHARGE"; vendorId: string }
  | { ignore: true; note: string }
  | { reset: true };

export async function decideBankLine(
  lineId: string,
  d: LineDecision,
  remember: { contains: string; allAccounts: boolean } | null,
  actor: Actor,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const line = await tx.bankLine.findUniqueOrThrow({ where: { id: lineId } });
    const before = { status: line.status, kind: line.kind, matchId: line.matchId, partyId: line.partyId, note: line.note };
    const stamp = { matchedAt: new Date(), matchedByName: actor.userName };
    let ruleKind: LineKind | null = null;
    let rulePartyId: string | null = null;

    if ("reset" in d) {
      await tx.bankLine.update({
        where: { id: lineId },
        data: { status: BankLineStatus.UNMATCHED, kind: null, matchId: null, partyId: null, note: null, ruleId: null, matchedAt: null, matchedByName: null },
      });
    } else if ("ignore" in d) {
      await tx.bankLine.update({ where: { id: lineId }, data: { status: BankLineStatus.IGNORED, kind: null, matchId: null, note: d.note, ...stamp } });
    } else if ("create" in d) {
      const isOut = line.amount.toNumber() < 0;
      if (!isOut) throw new BankInputError("Only money going out can be a payment to a vendor.");
      const id = await createFromLine(tx, line, d.create, d.vendorId, actor);
      await tx.bankLine.update({
        where: { id: lineId },
        data: { status: BankLineStatus.MATCHED, kind: d.create, matchId: id, partyId: d.vendorId, ...stamp },
      });
      ruleKind = d.create;
      rulePartyId = d.vendorId;
    } else if ("matchId" in d) {
      const clash = await tx.bankLine.findFirst({ where: { kind: d.kind as BankLineKind, matchId: d.matchId, id: { not: lineId } } });
      if (clash) throw new BankInputError("That record is already matched to another bank line.");
      await tx.bankLine.update({
        where: { id: lineId },
        data: { status: BankLineStatus.MATCHED, kind: d.kind as BankLineKind, matchId: d.matchId, ...stamp },
      });
    } else {
      if ((d.kind === "COD_PAYOUT" || d.kind === "COD_REMITTANCE") && !d.partyId) {
        throw new BankInputError(d.kind === "COD_PAYOUT" ? "Pick the customer paid." : "Pick the courier that remitted it.");
      }
      if (d.kind === "OTHER" && !d.note?.trim()) throw new BankInputError("Say what this money is.");
      await tx.bankLine.update({
        where: { id: lineId },
        data: { status: BankLineStatus.MATCHED, kind: d.kind as BankLineKind, matchId: null, partyId: d.partyId ?? null, note: d.note ?? null, ...stamp },
      });
      ruleKind = d.kind;
      rulePartyId = d.partyId ?? null;
    }

    if (remember && ruleKind && remember.contains.trim().length >= 3) {
      const rule = await tx.bankMatchRule.create({
        data: {
          bankAccountId: remember.allAccounts ? null : line.bankAccountId,
          contains: remember.contains.trim(),
          direction: line.amount.toNumber() >= 0 ? "IN" : "OUT",
          kind: ruleKind as BankLineKind,
          partyId: rulePartyId,
          note: "note" in d ? (d.note ?? null) : null,
          createdByName: actor.userName,
        },
      });
      await tx.bankLine.update({ where: { id: lineId }, data: { ruleId: rule.id } });
      await audit(tx, { entity: "BankMatchRule", entityId: rule.id, action: "create", after: rule, ...actor });
    }
    await audit(tx, { entity: "BankLine", entityId: lineId, action: "decide", before, after: d, ...actor });
  });
  // A new rule may settle other waiting lines straight away.
  if (remember) {
    const line = await prisma.bankLine.findUnique({ where: { id: lineId }, select: { bankAccountId: true } });
    if (line) await autoMatchAccount(line.bankAccountId, actor);
  }
}

/** Records a line could settle, for the match sheet (wider window than auto). */
export async function lineCandidates(lineId: string): Promise<Array<MatchCandidate & { referenceHit: boolean; days: number }>> {
  const line = await prisma.bankLine.findUniqueOrThrow({ where: { id: lineId } });
  return prisma.$transaction(async (tx) => {
    const cands = await buildCandidates(tx, line.date, line.date);
    return candidatesFor(
      { day: istDayKey(line.date), amount: line.amount.toNumber(), description: line.description, reference: line.reference },
      cands,
      10,
    ).slice(0, 10);
  });
}

// ---------------------------------------------------------------------------
// Positions
// ---------------------------------------------------------------------------

export interface AccountPosition {
  id: string;
  kind: "BANK" | "CASH";
  name: string;
  bankName: string | null;
  last4: string | null;
  openingBalance: number;
  openingDate: string;
  balance: number;
  /** The last balance a statement printed, and what the ledger says for that day. */
  lastStatement: { day: string; statement: number; ledger: number } | null;
  unmatched: number;
  lastImportAt: string | null;
}

export interface MoneyPositions {
  accounts: AccountPosition[];
  bankTotal: number;
  cashInHand: number;
  razorpay: {
    configured: boolean;
    lastSyncedDay: string | null;
    /** Top-ups paid by card or UPI that Razorpay has not settled yet. */
    onTheWay: number;
    onTheWayCount: number;
    /** Settled by Razorpay but not yet seen on a bank statement. */
    settledNotBanked: number;
    feesThisMonth: number;
  };
  cod: {
    deliveredTotal: number;
    remitted: number;
    /** Collected by couriers, not yet paid to us. */
    onTheWay: number;
    paidOut: number;
    /** Received or due for customers, not yet paid to them. */
    owedToCustomers: number;
    byCustomer: { orgId: string; name: string; collected: number; paidOut: number; owed: number }[];
  };
  unmatchedLines: number;
}

/** Razorpay fees without their GST, in [from, to). The margin's own cost line. */
export async function gatewayFees(from: Date, to: Date): Promise<number> {
  const s = await prisma.razorpaySettlementItem.aggregate({
    where: { occurredAt: { gte: from, lt: to } },
    _sum: { fee: true, tax: true },
  });
  return round2((s._sum.fee?.toNumber() ?? 0) - (s._sum.tax?.toNumber() ?? 0));
}

/** COD on domestic bookings delivered since the ledger starts, per org. */
async function codDelivered(): Promise<Map<string, { name: string; total: number }>> {
  const rows = await prisma.shipment.findMany({
    where: {
      mode: ShipmentMode.DOMESTIC,
      codEnabled: true,
      status: ShipmentStatus.DELIVERED,
      bookedAt: { gte: istMonthStart(LEDGER_HISTORY_START) },
    },
    select: { orgId: true, codAmount: true, org: { select: { name: true } } },
  });
  const by = new Map<string, { name: string; total: number }>();
  for (const r of rows) {
    const e = by.get(r.orgId) ?? { name: r.org.name, total: 0 };
    e.total += r.codAmount?.toNumber() ?? 0;
    by.set(r.orgId, e);
  }
  return by;
}

export const getMoneyPositions = cache(async (): Promise<MoneyPositions> => {
  const now = new Date();
  const monthStart = istMonthStart(istDayKey(now).slice(0, 7));
  const [accounts, sums, lastBal, unmatchedBy, imports, cashIn, deposits, topUps, settledItems, settlements, bankedSettl, lastSync, fees, cod, codLines] =
    await Promise.all([
      prisma.bankAccount.findMany({ where: { active: true }, orderBy: [{ kind: "asc" }, { name: "asc" }] }),
      prisma.bankLine.groupBy({ by: ["bankAccountId"], _sum: { amount: true } }),
      prisma.bankLine.findMany({
        where: { balance: { not: null } },
        orderBy: [{ date: "desc" }, { createdAt: "desc" }],
        distinct: ["bankAccountId"],
        select: { bankAccountId: true, date: true, balance: true },
      }),
      prisma.bankLine.groupBy({ by: ["bankAccountId"], where: { status: BankLineStatus.UNMATCHED }, _count: true }),
      prisma.bankStatementImport.groupBy({ by: ["bankAccountId"], _max: { createdAt: true } }),
      prisma.paymentCollection.aggregate({
        where: { reversedAt: null, method: PaymentCollectionMethod.CASH, collectedAt: { gte: istMonthStart(LEDGER_HISTORY_START) } },
        _sum: { amount: true },
      }),
      prisma.bankLine.aggregate({ where: { kind: BankLineKind.CASH_DEPOSIT, status: { not: BankLineStatus.IGNORED } }, _sum: { amount: true } }),
      prisma.walletTransaction.findMany({
        where: {
          type: WalletTxnType.TOP_UP,
          status: WalletTxnStatus.SUCCESS,
          razorpayPaymentId: { not: null },
          createdAt: { gte: new Date(now.getTime() - 30 * 86_400_000) },
        },
        select: { razorpayPaymentId: true, amount: true },
      }),
      prisma.razorpaySettlementItem.findMany({
        where: { occurredAt: { gte: new Date(now.getTime() - 40 * 86_400_000) } },
        select: { id: true },
      }),
      prisma.razorpaySettlement.findMany({
        where: { settledAt: { gte: new Date(now.getTime() - 60 * 86_400_000) } },
        select: { id: true, amount: true },
      }),
      prisma.bankLine.findMany({ where: { kind: BankLineKind.RAZORPAY_SETTLEMENT, matchId: { not: null } }, select: { matchId: true } }),
      prisma.razorpaySyncDay.findFirst({ orderBy: { day: "desc" }, select: { day: true } }),
      gatewayFees(monthStart, now),
      codDelivered(),
      prisma.bankLine.findMany({
        where: { kind: { in: [BankLineKind.COD_REMITTANCE, BankLineKind.COD_PAYOUT] }, status: { not: BankLineStatus.IGNORED } },
        select: { kind: true, amount: true, partyId: true },
      }),
    ]);

  const sumBy = new Map(sums.map((s) => [s.bankAccountId, s._sum.amount?.toNumber() ?? 0]));
  const unmBy = new Map(unmatchedBy.map((u) => [u.bankAccountId, u._count]));
  const impBy = new Map(imports.map((i) => [i.bankAccountId, i._max.createdAt]));
  const cashTotal = round2((cashIn._sum.amount?.toNumber() ?? 0) - (deposits._sum.amount?.toNumber() ?? 0));

  const positions: AccountPosition[] = [];
  for (const a of accounts) {
    const opening = a.openingBalance.toNumber();
    const lb = lastBal.find((l) => l.bankAccountId === a.id);
    let lastStatement: AccountPosition["lastStatement"] = null;
    if (lb) {
      const upTo = await prisma.bankLine.aggregate({ where: { bankAccountId: a.id, date: { lte: lb.date } }, _sum: { amount: true } });
      lastStatement = { day: istDayKey(lb.date), statement: lb.balance!.toNumber(), ledger: round2(opening + (upTo._sum.amount?.toNumber() ?? 0)) };
    }
    positions.push({
      id: a.id,
      kind: a.kind,
      name: a.name,
      bankName: a.bankName,
      last4: a.last4,
      openingBalance: opening,
      openingDate: a.openingDate.toISOString(),
      balance: a.kind === BankAccountKind.CASH ? round2(opening + cashTotal) : round2(opening + (sumBy.get(a.id) ?? 0)),
      lastStatement,
      unmatched: unmBy.get(a.id) ?? 0,
      lastImportAt: impBy.get(a.id)?.toISOString() ?? null,
    });
  }

  const settledIds = new Set(settledItems.map((i) => i.id));
  const pending = topUps.filter((t) => !settledIds.has(t.razorpayPaymentId!));
  const banked = new Set(bankedSettl.map((b) => b.matchId));

  const remitted = codLines.filter((l) => l.kind === BankLineKind.COD_REMITTANCE).reduce((s, l) => s + l.amount.toNumber(), 0);
  const payoutBy = new Map<string, number>();
  for (const l of codLines.filter((x) => x.kind === BankLineKind.COD_PAYOUT && x.partyId)) {
    payoutBy.set(l.partyId!, (payoutBy.get(l.partyId!) ?? 0) + Math.abs(l.amount.toNumber()));
  }
  const byCustomer = [...cod.entries()]
    .map(([orgId, v]) => {
      const paidOut = round2(payoutBy.get(orgId) ?? 0);
      return { orgId, name: v.name, collected: round2(v.total), paidOut, owed: round2(v.total - paidOut) };
    })
    .filter((c) => c.collected || c.paidOut)
    .sort((a, b) => b.owed - a.owed);
  const deliveredTotal = round2([...cod.values()].reduce((s, v) => s + v.total, 0));
  const paidOut = round2([...payoutBy.values()].reduce((s, v) => s + v, 0));

  return {
    accounts: positions,
    bankTotal: round2(positions.filter((p) => p.kind === "BANK").reduce((s, p) => s + p.balance, 0)),
    cashInHand: round2(positions.filter((p) => p.kind === "CASH").reduce((s, p) => s + p.balance, 0)),
    razorpay: {
      configured: Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET),
      lastSyncedDay: lastSync?.day ?? null,
      onTheWay: round2(pending.reduce((s, t) => s + t.amount.toNumber(), 0)),
      onTheWayCount: pending.length,
      settledNotBanked: round2(settlements.filter((s) => !banked.has(s.id)).reduce((s, x) => s + x.amount.toNumber(), 0)),
      feesThisMonth: fees,
    },
    cod: {
      deliveredTotal,
      remitted: round2(remitted),
      onTheWay: round2(deliveredTotal - remitted),
      paidOut,
      owedToCustomers: round2(byCustomer.reduce((s, c) => s + Math.max(0, c.owed), 0)),
      byCustomer,
    },
    unmatchedLines: [...unmBy.values()].reduce((s, n) => s + n, 0),
  };
});

// ---------------------------------------------------------------------------
// Lines for one account
// ---------------------------------------------------------------------------

export interface BankLineRow {
  id: string;
  date: string;
  description: string;
  reference: string | null;
  amount: number;
  balance: number | null;
  status: "UNMATCHED" | "AUTO_MATCHED" | "MATCHED" | "IGNORED";
  kind: LineKind | null;
  matchId: string | null;
  partyId: string | null;
  note: string | null;
  matchedByName: string | null;
}

export async function listAccountLines(accountId: string, p: { status: "ALL" | "UNMATCHED"; from: Date; to: Date }): Promise<BankLineRow[]> {
  const rows = await prisma.bankLine.findMany({
    where: {
      bankAccountId: accountId,
      date: { gte: p.from, lt: p.to },
      ...(p.status === "UNMATCHED" ? { status: BankLineStatus.UNMATCHED } : {}),
    },
    orderBy: [{ date: "desc" }, { createdAt: "desc" }],
    take: 2000,
  });
  return rows.map((r) => ({
    id: r.id,
    date: r.date.toISOString(),
    description: r.description,
    reference: r.reference,
    amount: r.amount.toNumber(),
    balance: r.balance?.toNumber() ?? null,
    status: r.status,
    kind: r.kind,
    matchId: r.matchId,
    partyId: r.partyId,
    note: r.note,
    matchedByName: r.matchedByName,
  }));
}


