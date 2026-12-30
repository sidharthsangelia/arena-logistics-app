/**
 * lib/ledger/export.server.ts
 *
 * The ledger's Excel export (docs/adminLedger.md section 9, Reports): one
 * workbook for a date range, laid out for the CA and for the boss's own
 * spreadsheets. Tally XML comes later, once the CA gives ledger names.
 *
 * Sheets:
 *   Summary          the range's gross margin, GST charged, and what is owed
 *   Sales P&L        one row per sale with revenue, cost, margin, state
 *   By customer      \
 *   By vendor         | the four margin slices
 *   By destination    |
 *   By business line /
 *   Sales register   every tax invoice and manual invoice in the range, GST split
 *   GST by month     GST charged per IST month
 *   Vendor bills     every vendor bill dated in the range, posted or not
 *   GST paid         GST on posted vendor bills per month (input tax), beside GST charged
 *   Bank lines       every statement line in the range and what it was matched to
 *   Gateway fees     Razorpay fees and their GST per month
 *   Customer balances owed, aging and wallet held, as of today
 *
 * Amounts are numbers with two decimals, never text, so the sheet adds up.
 * Callers do the requireLedgerAccess() check.
 */

import "server-only";

import ExcelJS from "exceljs";

import { prisma } from "@/utils/db";
import { ManualInvoiceDocType, ManualInvoiceStatus, TaxDocType } from "@/generated/prisma";
import { PALETTE, fill, font, headerBorder } from "@/lib/rateSweep/excel/theme";

import {
  AGING_BUCKETS,
  BUSINESS_LINE_LABELS,
  CUSTOMER_KIND_LABELS,
  MARGIN_SLICES,
  MARGIN_SLICE_LABELS,
  PNL_STATE_LABELS,
} from "./config";
import { getCustomerBalances } from "./customers.server";
import { istDayKey, istMonthKey, monthLabel } from "./dates";
import { round2 } from "./money";
import { groupBy, totalsOf, type MarginGroup } from "./pnl";
import { loadPnlRows } from "./pnl.server";
import { gatewayFees } from "./bank/bank.server";
import { LINE_KIND_LABELS } from "./bank/match";

const MONEY = "#,##,##0.00;[Red]-#,##,##0.00;0.00";
const PCT = '0.0"%";[Red]-0.0"%";0.0"%"';

interface Col {
  header: string;
  key: string;
  width: number;
  money?: boolean;
  pct?: boolean;
}

function addTable(
  wb: ExcelJS.Workbook,
  name: string,
  title: string,
  cols: Col[],
  rows: Record<string, unknown>[],
): ExcelJS.Worksheet {
  const ws = wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: 3 }] });
  ws.getCell("A1").value = title;
  ws.getCell("A1").font = font.sheetTitle;
  ws.getRow(1).height = 26;
  ws.columns = cols.map((c) => ({ key: c.key, width: c.width }));

  const head = ws.getRow(3);
  cols.forEach((c, i) => {
    const cell = head.getCell(i + 1);
    cell.value = c.header;
    cell.font = font.tableHeader;
    cell.fill = fill(PALETTE.accent);
    cell.border = headerBorder();
    cell.alignment = { vertical: "middle", horizontal: c.money || c.pct ? "right" : "left", wrapText: true };
  });
  head.height = 28;

  rows.forEach((r, idx) => {
    const row = ws.getRow(4 + idx);
    cols.forEach((c, i) => {
      const cell = row.getCell(i + 1);
      const v = r[c.key];
      cell.value = v == null ? null : (v as ExcelJS.CellValue);
      cell.font = font.body;
      if (c.money) cell.numFmt = MONEY;
      if (c.pct) cell.numFmt = PCT;
      if (idx % 2 === 1) cell.fill = fill(PALETTE.paperAlt);
    });
  });
  ws.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3, column: cols.length } };
  return ws;
}

const GROUP_COLS: Col[] = [
  { header: "Name", key: "label", width: 34 },
  { header: "Sales", key: "count", width: 9 },
  { header: "Revenue (ex GST)", key: "revenue", width: 16, money: true },
  { header: "Vendor cost (ex GST)", key: "cost", width: 18, money: true },
  { header: "Gross margin", key: "margin", width: 16, money: true },
  { header: "Margin %", key: "marginPct", width: 10, pct: true },
  { header: "Still estimated %", key: "estimatedSharePct", width: 14, pct: true },
  { header: "Revenue with no cost", key: "revenueNoCost", width: 18, money: true },
  { header: "Loss-making sales", key: "lossCount", width: 14 },
  { header: "Cancelled", key: "cancelled", width: 10 },
];

function groupRows(groups: MarginGroup[]): Record<string, unknown>[] {
  return groups.map((g) => ({ ...g }));
}

export async function buildLedgerWorkbook(range: { from: Date; to: Date; fromKey: string; toKey: string }): Promise<Buffer> {
  const [rows, bookingInvoices, manualInvoices, balances, vendorBills] = await Promise.all([
    loadPnlRows(range.from, range.to),
    prisma.shipmentInvoice.findMany({
      where: { issueDate: { gte: range.from, lt: range.to }, invoiceNumber: { not: null } },
      select: {
        invoiceNumber: true,
        docType: true,
        issueDate: true,
        status: true,
        placeOfSupplyName: true,
        taxableValue: true,
        cgstAmount: true,
        sgstAmount: true,
        igstAmount: true,
        total: true,
        org: { select: { name: true } },
        shipment: { select: { shipmentNumber: true } },
      },
      orderBy: { issueDate: "asc" },
    }),
    prisma.manualInvoice.findMany({
      where: {
        issueDate: { gte: range.from, lt: range.to },
        invoiceNumber: { not: null },
        deletedAt: null,
        status: { in: [ManualInvoiceStatus.ISSUED, ManualInvoiceStatus.PAID, ManualInvoiceStatus.CANCELLED] },
      },
      select: {
        invoiceNumber: true,
        docType: true,
        issueDate: true,
        status: true,
        placeOfSupplyName: true,
        taxableValue: true,
        cgstAmount: true,
        sgstAmount: true,
        igstAmount: true,
        total: true,
        billingParty: { select: { legalName: true, gstin: true } },
      },
      orderBy: { issueDate: "asc" },
    }),
    getCustomerBalances(),
    prisma.vendorBill.findMany({
      where: { billDate: { gte: range.from, lt: range.to } },
      orderBy: { billDate: "asc" },
      select: {
        billNumber: true,
        type: true,
        billDate: true,
        dueDate: true,
        status: true,
        paidFrom: true,
        taxableTotal: true,
        gstTotal: true,
        billTotal: true,
        tdsAmount: true,
        vendor: { select: { legalName: true, tradeName: true, gstin: true } },
        _count: { select: { lines: true } },
      },
    }),
  ]);

  const wb = new ExcelJS.Workbook();
  wb.creator = "Arena ledger";
  wb.created = new Date();

  // ── Summary ──
  const t = totalsOf(rows);
  const fees = await gatewayFees(range.from, range.to);
  const summary = wb.addWorksheet("Summary");
  summary.columns = [{ width: 36 }, { width: 20 }];
  summary.getCell("A1").value = "Arena ledger: gross margin";
  summary.getCell("A1").font = font.title;
  summary.getRow(1).height = 36;
  summary.getCell("A2").value = `${range.fromKey} to ${range.toKey} (IST). Gross margin is revenue minus vendor cost, before office expenses. Not the statutory books.`;
  summary.getCell("A2").font = font.bodySoft;
  const lines: [string, number | null, "money" | "pct" | "int"][] = [
    ["Sales", t.count, "int"],
    ["Cancelled", t.cancelled, "int"],
    ["Revenue (ex GST)", t.revenue, "money"],
    ["Vendor cost (ex GST)", t.cost, "money"],
    ["Gross margin", t.margin, "money"],
    ["Margin %", t.marginPct, "pct"],
    ["Payment gateway fees (ex GST)", fees, "money"],
    ["Margin after gateway fees", round2(t.margin - fees), "money"],
    ["Share of revenue still on estimated cost %", t.estimatedSharePct, "pct"],
    ["Revenue with no cost recorded (left out of margin)", t.revenueNoCost, "money"],
    ["Loss-making sales", t.lossCount, "int"],
    ["GST charged", t.gst, "money"],
    ["Owed to us today", balances.totals.owed, "money"],
    ["Owed to us for over 30 days", balances.totals.late, "money"],
    ["Customer wallets we hold today", balances.totals.walletHeld, "money"],
  ];
  lines.forEach(([label, value, kind], i) => {
    const r = summary.getRow(4 + i);
    r.getCell(1).value = label;
    r.getCell(1).font = font.body;
    r.getCell(2).value = value;
    r.getCell(2).font = font.bodyStrong;
    if (kind === "money") r.getCell(2).numFmt = MONEY;
    if (kind === "pct") r.getCell(2).numFmt = PCT;
  });

  // ── Sales P&L ──
  addTable(
    wb,
    "Sales P&L",
    "Sales P&L",
    [
      { header: "Date (IST)", key: "day", width: 12 },
      { header: "Kind", key: "kind", width: 14 },
      { header: "Reference", key: "reference", width: 20 },
      { header: "AWB", key: "awb", width: 18 },
      { header: "Customer", key: "customerName", width: 30 },
      { header: "Customer type", key: "customerKind", width: 18 },
      { header: "Business line", key: "line", width: 18 },
      { header: "Vendor", key: "vendorName", width: 16 },
      { header: "Destination", key: "destinationName", width: 22 },
      { header: "Paid (incl GST)", key: "gross", width: 14, money: true },
      { header: "Discount", key: "discount", width: 11, money: true },
      { header: "GST", key: "gst", width: 11, money: true },
      { header: "Revenue (ex GST)", key: "revenue", width: 15, money: true },
      { header: "Main vendor cost", key: "costMain", width: 15, money: true },
      { header: "First mile cost", key: "costFirstMile", width: 14, money: true },
      { header: "Total cost", key: "cost", width: 13, money: true },
      { header: "Gross margin", key: "margin", width: 13, money: true },
      { header: "Margin %", key: "marginPct", width: 10, pct: true },
      { header: "State", key: "state", width: 16 },
      { header: "Cost from", key: "costSource", width: 14 },
    ],
    rows.map((r) => ({
      ...r,
      day: istDayKey(new Date(r.date)),
      kind: r.kind === "SHIPMENT" ? "Shipment" : "Manual invoice",
      customerKind: CUSTOMER_KIND_LABELS[r.customerKind],
      line: BUSINESS_LINE_LABELS[r.businessLine] + (r.revenueFirstMile ? " + first mile" : ""),
      state: PNL_STATE_LABELS[r.state] + (r.isLoss ? " (loss)" : ""),
      costSource: { BOOKING: "Booking", FORMULA: "Worked back", IMPORT: "Vendor sheet", BILL: "Vendor bill", NONE: "None" }[r.costSource],
    })),
  );

  // ── Slices ──
  for (const slice of MARGIN_SLICES) {
    addTable(
      wb,
      `By ${MARGIN_SLICE_LABELS[slice].toLowerCase()}`,
      `Gross margin by ${MARGIN_SLICE_LABELS[slice].toLowerCase()}`,
      GROUP_COLS,
      groupRows(groupBy(rows, slice)),
    );
  }

  // ── Sales register ──
  const register = [
    ...bookingInvoices.map((i) => {
      const sign = i.docType === TaxDocType.CREDIT_NOTE ? -1 : 1;
      return {
        day: istDayKey(i.issueDate),
        number: i.invoiceNumber,
        kind: i.docType === TaxDocType.CREDIT_NOTE ? "Booking credit note" : "Booking invoice",
        customer: i.org.name,
        gstin: null as string | null,
        reference: i.shipment.shipmentNumber,
        pos: i.placeOfSupplyName,
        status: i.status,
        taxable: sign * i.taxableValue.toNumber(),
        cgst: sign * i.cgstAmount.toNumber(),
        sgst: sign * i.sgstAmount.toNumber(),
        igst: sign * i.igstAmount.toNumber(),
        total: sign * i.total.toNumber(),
        sortAt: i.issueDate.getTime(),
      };
    }),
    ...manualInvoices.map((i) => {
      const sign = i.docType === ManualInvoiceDocType.CREDIT_NOTE ? -1 : 1;
      return {
        day: istDayKey(i.issueDate),
        number: i.invoiceNumber,
        kind: i.docType === ManualInvoiceDocType.CREDIT_NOTE ? "Manual credit note" : "Manual invoice",
        customer: i.billingParty.legalName,
        gstin: i.billingParty.gstin,
        reference: null,
        pos: i.placeOfSupplyName,
        status: i.status,
        taxable: sign * i.taxableValue.toNumber(),
        cgst: sign * i.cgstAmount.toNumber(),
        sgst: sign * i.sgstAmount.toNumber(),
        igst: sign * i.igstAmount.toNumber(),
        total: sign * i.total.toNumber(),
        sortAt: i.issueDate.getTime(),
      };
    }),
  ].sort((a, b) => a.sortAt - b.sortAt);

  addTable(
    wb,
    "Sales register",
    "Sales register (every invoice and credit note issued in the range)",
    [
      { header: "Date (IST)", key: "day", width: 12 },
      { header: "Number", key: "number", width: 20 },
      { header: "Kind", key: "kind", width: 20 },
      { header: "Customer", key: "customer", width: 32 },
      { header: "GSTIN", key: "gstin", width: 18 },
      { header: "Shipment", key: "reference", width: 18 },
      { header: "Place of supply", key: "pos", width: 18 },
      { header: "Status", key: "status", width: 12 },
      { header: "Taxable", key: "taxable", width: 14, money: true },
      { header: "CGST", key: "cgst", width: 12, money: true },
      { header: "SGST", key: "sgst", width: 12, money: true },
      { header: "IGST", key: "igst", width: 12, money: true },
      { header: "Total", key: "total", width: 14, money: true },
    ],
    register,
  );

  // ── GST by month ──
  // A cancelled booking invoice still counts: GST on it stands until its credit
  // note is issued, and that credit note is already in the register as a
  // negative row. A cancelled manual invoice was voided outright, so it is out.
  const gst = new Map<string, { taxable: number; cgst: number; sgst: number; igst: number; total: number }>();
  for (const r of register) {
    if (r.kind === "Manual invoice" && r.status === "CANCELLED") continue;
    const m = istMonthKey(new Date(r.sortAt));
    const g = gst.get(m) ?? { taxable: 0, cgst: 0, sgst: 0, igst: 0, total: 0 };
    g.taxable += r.taxable;
    g.cgst += r.cgst;
    g.sgst += r.sgst;
    g.igst += r.igst;
    g.total += r.total;
    gst.set(m, g);
  }
  addTable(
    wb,
    "GST by month",
    "GST charged by month",
    [
      { header: "Month", key: "month", width: 12 },
      { header: "Taxable", key: "taxable", width: 16, money: true },
      { header: "CGST", key: "cgst", width: 14, money: true },
      { header: "SGST", key: "sgst", width: 14, money: true },
      { header: "IGST", key: "igst", width: 14, money: true },
      { header: "Total GST", key: "gstTotal", width: 14, money: true },
      { header: "Invoice total", key: "total", width: 16, money: true },
    ],
    [...gst.entries()]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([m, g]) => ({
        month: monthLabel(m),
        taxable: round2(g.taxable),
        cgst: round2(g.cgst),
        sgst: round2(g.sgst),
        igst: round2(g.igst),
        gstTotal: round2(g.cgst + g.sgst + g.igst),
        total: round2(g.total),
      })),
  );

  // ── Vendor bills ──
  const vb = vendorBills.map((b) => {
    const sign = b.type === "CREDIT_NOTE" ? -1 : 1;
    return {
      day: istDayKey(b.billDate),
      vendor: b.vendor.tradeName || b.vendor.legalName,
      gstin: b.vendor.gstin,
      number: b.billNumber,
      kind: { INVOICE: "Invoice", CREDIT_NOTE: "Credit note", DEBIT_NOTE: "Debit note" }[b.type],
      status: { READING: "Reading", NEEDS_REVIEW: "Needs review", POSTED: "Posted", VOID: "Void" }[b.status],
      paidFrom: { UNPAID: "To be paid", VENDOR_WALLET: "Vendor wallet", BANK: "Bank" }[b.paidFrom],
      due: b.dueDate ? istDayKey(b.dueDate) : null,
      lines: b._count.lines,
      taxable: sign * b.taxableTotal.toNumber(),
      gst: sign * b.gstTotal.toNumber(),
      total: sign * b.billTotal.toNumber(),
      tds: b.tdsAmount.toNumber(),
      posted: b.status === "POSTED",
      sortAt: b.billDate.getTime(),
    };
  });
  addTable(
    wb,
    "Vendor bills",
    "Vendor bills dated in the range (credit notes negative)",
    [
      { header: "Date (IST)", key: "day", width: 12 },
      { header: "Vendor", key: "vendor", width: 22 },
      { header: "Vendor GSTIN", key: "gstin", width: 18 },
      { header: "Number", key: "number", width: 20 },
      { header: "Kind", key: "kind", width: 12 },
      { header: "State", key: "status", width: 13 },
      { header: "Paid from", key: "paidFrom", width: 14 },
      { header: "Due", key: "due", width: 12 },
      { header: "Lines", key: "lines", width: 8 },
      { header: "Taxable", key: "taxable", width: 14, money: true },
      { header: "GST", key: "gst", width: 12, money: true },
      { header: "Total", key: "total", width: 14, money: true },
    ],
    vb,
  );

  // ── GST paid to vendors, by month, against GST charged ──
  const paid = new Map<string, number>();
  for (const b of vb) {
    if (!b.posted) continue;
    const m = istMonthKey(new Date(b.sortAt));
    paid.set(m, (paid.get(m) ?? 0) + b.gst);
  }
  const months = [...new Set([...gst.keys(), ...paid.keys()])].sort();
  addTable(
    wb,
    "GST paid",
    "GST charged to customers against GST paid on posted vendor bills",
    [
      { header: "Month", key: "month", width: 12 },
      { header: "GST charged", key: "charged", width: 16, money: true },
      { header: "GST paid to vendors", key: "paid", width: 18, money: true },
      { header: "Difference", key: "net", width: 14, money: true },
    ],
    months.map((m) => {
      const g = gst.get(m);
      const charged = g ? round2(g.cgst + g.sgst + g.igst) : 0;
      const p2 = round2(paid.get(m) ?? 0);
      return { month: monthLabel(m), charged, paid: p2, net: round2(charged - p2) };
    }),
  );

  // ── Bank lines and gateway fees ──
  const [bankLines, feeItems] = await Promise.all([
    prisma.bankLine.findMany({
      where: { date: { gte: range.from, lt: range.to } },
      orderBy: [{ date: "asc" }, { createdAt: "asc" }],
      select: { date: true, description: true, reference: true, amount: true, status: true, kind: true, note: true, bankAccount: { select: { name: true } } },
    }),
    prisma.razorpaySettlementItem.findMany({
      where: { occurredAt: { gte: range.from, lt: range.to } },
      select: { occurredAt: true, amount: true, fee: true, tax: true },
    }),
  ]);
  addTable(
    wb,
    "Bank lines",
    "Bank statement lines in the range",
    [
      { header: "Date (IST)", key: "day", width: 12 },
      { header: "Account", key: "account", width: 18 },
      { header: "Narration", key: "description", width: 48 },
      { header: "Reference", key: "reference", width: 18 },
      { header: "In", key: "in", width: 14, money: true },
      { header: "Out", key: "out", width: 14, money: true },
      { header: "What it is", key: "kind", width: 26 },
      { header: "Note", key: "note", width: 24 },
    ],
    bankLines.map((l) => {
      const a = l.amount.toNumber();
      return {
        day: istDayKey(l.date),
        account: l.bankAccount.name,
        description: l.description,
        reference: l.reference,
        in: a > 0 ? a : null,
        out: a < 0 ? -a : null,
        kind: l.status === "UNMATCHED" ? "To match" : l.status === "IGNORED" ? "Not ledger money" : l.kind ? LINE_KIND_LABELS[l.kind] : "",
        note: l.note,
      };
    }),
  );
  const feeBy = new Map<string, { gross: number; fee: number; tax: number; n: number }>();
  for (const i of feeItems) {
    const m = istMonthKey(i.occurredAt);
    const e = feeBy.get(m) ?? { gross: 0, fee: 0, tax: 0, n: 0 };
    e.gross += i.amount.toNumber();
    e.fee += i.fee.toNumber();
    e.tax += i.tax.toNumber();
    e.n += 1;
    feeBy.set(m, e);
  }
  addTable(
    wb,
    "Gateway fees",
    "Razorpay fees by month (the margin's own cost line is the fee without GST)",
    [
      { header: "Month", key: "month", width: 12 },
      { header: "Payments", key: "n", width: 10 },
      { header: "Taken", key: "gross", width: 16, money: true },
      { header: "Fee incl GST", key: "fee", width: 14, money: true },
      { header: "GST on fee", key: "tax", width: 12, money: true },
      { header: "Fee without GST", key: "net", width: 16, money: true },
    ],
    [...feeBy.entries()]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([m, e]) => ({ month: monthLabel(m), n: e.n, gross: round2(e.gross), fee: round2(e.fee), tax: round2(e.tax), net: round2(e.fee - e.tax) })),
  );

  // ── Customer balances ──
  addTable(
    wb,
    "Customer balances",
    `Customer balances as of ${istDayKey(new Date())}`,
    [
      { header: "Customer", key: "name", width: 34 },
      { header: "Type", key: "kindLabel", width: 18 },
      { header: "Owed to us", key: "owed", width: 14, money: true },
      ...AGING_BUCKETS.map((b) => ({ header: b.label, key: b.key, width: 14, money: true })),
      { header: "Wallet we hold", key: "walletBalance", width: 14, money: true },
      { header: "Billed this FY", key: "billedFy", width: 15, money: true },
      { header: "Received this FY", key: "receivedFy", width: 16, money: true },
    ],
    balances.rows.map((r) => ({ ...r, ...r.aging, kindLabel: CUSTOMER_KIND_LABELS[r.kind] })),
  );

  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out as ArrayBuffer);
}
