/**
 * utils/ledgerBank.test.ts
 *
 * The admin ledger's bank side (docs/adminLedger.md section 8): reading the
 * statement layouts Indian banks export, telling overlapping statements apart,
 * matching lines to records without guessing, learned rules, and Razorpay's
 * settlement report.
 *
 * Run: node --import tsx --test "utils/*.test.ts"
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  dedupeKeys,
  findHeader,
  guessMapping,
  parseMoney,
  parseStatement,
  parseStatementDate,
  type Cell,
} from "../lib/ledger/bank/statement";
import { autoMatchAll, autoPick, candidatesFor, findRule, suggestRuleText, type MatchCandidate } from "../lib/ledger/bank/match";
import { mapReconItem, settlementsFromItems } from "../lib/ledger/bank/razorpay";

describe("statement dates and amounts", () => {
  it("reads the date styles banks use, day first", () => {
    assert.equal(parseStatementDate("26/12/2026"), "2026-12-26");
    assert.equal(parseStatementDate("26/12/26"), "2026-12-26");
    assert.equal(parseStatementDate("05-01-2027"), "2027-01-05");
    assert.equal(parseStatementDate("26-Dec-2026"), "2026-12-26");
    assert.equal(parseStatementDate("26 Dec 2026"), "2026-12-26");
    assert.equal(parseStatementDate("2026-12-26T00:00:00"), "2026-12-26");
    assert.equal(parseStatementDate("12/26/2026", "MDY"), "2026-12-26");
    assert.equal(parseStatementDate(46382), "2026-12-26");
    assert.equal(parseStatementDate("31/02/2026"), null);
    assert.equal(parseStatementDate("Opening balance"), null);
  });

  it("reads amounts with commas, brackets, Dr and Cr", () => {
    assert.equal(parseMoney("1,23,456.78"), 123456.78);
    assert.equal(parseMoney("(500.00)"), -500);
    assert.equal(parseMoney("500.00 Dr"), -500);
    assert.equal(parseMoney("500.00 Cr"), 500);
    assert.equal(parseMoney(""), 0);
    assert.equal(parseMoney("-"), 0);
    assert.ok(Number.isNaN(parseMoney("abc")));
  });
});

describe("statement layouts", () => {
  // HDFC style: account details above, two money columns, a closing balance.
  const hdfc: Cell[][] = [
    ["HDFC BANK Ltd.", null, null, null, null, null, null],
    ["Account No : 50200012345678", null, null, null, null, null, null],
    ["Statement From : 01/12/2026 To : 26/12/2026", null, null, null, null, null, null],
    [null, null, null, null, null, null, null],
    ["Date", "Narration", "Chq./Ref.No.", "Value Dt", "Withdrawal Amt.", "Deposit Amt.", "Closing Balance"],
    ["01/12/26", "NEFT CR-RAZORPAY SOFTWARE-SETL123", "UTR998877665544", "01/12/26", null, "48,500.00", "1,48,500.00"],
    ["02/12/26", "IMPS-ARAMEX INDIA PVT LTD-INV", "4455667788", "02/12/26", "20,000.00", null, "1,28,500.00"],
    [null, "CONTINUED NARRATION", null, null, null, null, null],
    ["02/12/26", "CHRG: NEFT CHARGES", null, "02/12/26", "5.90", null, "1,28,494.10"],
    ["**Statement Summary**", null, null, null, null, null, null],
  ];

  it("finds the header below the account details and guesses the columns", () => {
    const h = findHeader(hdfc)!;
    assert.equal(h.row, 4);
    const m = guessMapping(h.headers)!;
    assert.equal(m.date, "Date");
    assert.equal(m.description, "Narration");
    assert.equal(m.reference, "Chq./Ref.No.");
    assert.equal(m.debit, "Withdrawal Amt.");
    assert.equal(m.credit, "Deposit Amt.");
    assert.equal(m.balance, "Closing Balance");
  });

  it("reads the lines, joins a wrapped narration and skips the summary", () => {
    const h = findHeader(hdfc)!;
    const { lines, errors } = parseStatement(hdfc, h.row, h.headers, guessMapping(h.headers)!);
    assert.equal(errors.length, 0);
    assert.equal(lines.length, 3);
    assert.deepEqual(
      lines.map((l) => [l.day, l.amount]),
      [
        ["2026-12-01", 48500],
        ["2026-12-02", -20000],
        ["2026-12-02", -5.9],
      ],
    );
    assert.match(lines[1].description, /CONTINUED NARRATION$/);
    assert.equal(lines[2].balance, 128494.1);
  });

  it("reads a one-amount layout with a Dr/Cr column", () => {
    const grid: Cell[][] = [
      ["Tran Date", "Particulars", "Amount", "Dr/Cr", "Balance"],
      ["26-Dec-2026", "UPI/ACME LOGISTICS", "1,000.00", "CR", "5,000.00"],
      ["26-Dec-2026", "NEFT SHIPMOZO", "2,500.00", "DR", "2,500.00"],
    ];
    const h = findHeader(grid)!;
    const m = guessMapping(h.headers)!;
    assert.equal(m.amount, "Amount");
    assert.equal(m.drCr, "Dr/Cr");
    const { lines } = parseStatement(grid, h.row, h.headers, m);
    assert.deepEqual(lines.map((l) => l.amount), [1000, -2500]);
  });

  it("gives identical rows on one day different keys, and the same keys next time", () => {
    const lines = [
      { rowNo: 1, day: "2026-12-02", description: "SMS CHARGES", reference: null, amount: -5.9, balance: null },
      { rowNo: 2, day: "2026-12-02", description: "SMS CHARGES", reference: null, amount: -5.9, balance: null },
    ];
    const a = dedupeKeys(lines);
    assert.notEqual(a[0], a[1]);
    assert.deepEqual(dedupeKeys(lines), a);
  });
});

describe("matching", () => {
  const cands: MatchCandidate[] = [
    { kind: "RAZORPAY_SETTLEMENT", id: "setl_1", amount: 48500, day: "2026-12-01", references: ["UTR998877665544"], label: "Razorpay" },
    { kind: "VENDOR_PAYMENT", id: "vp1", amount: -20000, day: "2026-11-30", references: ["4455667788"], label: "Aramex" },
    { kind: "PAYMENT_COLLECTION", id: "pc1", amount: 5000, day: "2026-12-03", references: [], label: "A" },
    { kind: "PAYMENT_COLLECTION", id: "pc2", amount: 5000, day: "2026-12-03", references: [], label: "B" },
  ];

  it("matches on amount, direction and date, preferring a reference", () => {
    const c = candidatesFor({ day: "2026-12-01", amount: 48500, description: "NEFT CR-RAZORPAY", reference: "UTR998877665544" }, cands);
    assert.equal(c.length, 1);
    assert.equal(c[0].referenceHit, true);
    assert.equal(autoPick(c)?.id, "setl_1");
  });

  it("never matches money in to money out, or outside the window", () => {
    assert.equal(candidatesFor({ day: "2026-12-02", amount: 20000, description: "", reference: null }, cands).length, 0);
    assert.equal(candidatesFor({ day: "2026-12-09", amount: -20000, description: "", reference: null }, cands).length, 0);
  });

  it("leaves two equal candidates to a person", () => {
    const c = candidatesFor({ day: "2026-12-03", amount: 5000, description: "UPI", reference: null }, cands);
    assert.equal(c.length, 2);
    assert.equal(autoPick(c), null);
  });

  it("uses each record once across a statement", () => {
    const one: MatchCandidate[] = [{ kind: "VENDOR_RECHARGE", id: "r1", amount: -1000, day: "2026-12-05", references: [], label: "x" }];
    const picks = autoMatchAll(
      [
        { day: "2026-12-05", amount: -1000, description: "A", reference: null },
        { day: "2026-12-05", amount: -1000, description: "B", reference: null },
      ],
      one,
    );
    assert.equal(picks[0]?.id, "r1");
    assert.equal(picks[1], null);
  });
});

describe("learned rules", () => {
  const rules = [
    { id: "any", bankAccountId: null, contains: "ARAMEX", direction: "OUT", active: true },
    { id: "mine", bankAccountId: "acc1", contains: "ARAMEX INDIA", direction: "OUT", active: true },
    { id: "off", bankAccountId: null, contains: "SHIPMOZO", direction: "OUT", active: false },
  ];

  it("prefers the account's own, most specific rule", () => {
    const r = findRule({ day: "2026-12-02", amount: -100, description: "IMPS-ARAMEX INDIA PVT", reference: null, bankAccountId: "acc1" }, rules);
    assert.equal(r?.id, "mine");
    const other = findRule({ day: "2026-12-02", amount: -100, description: "IMPS-ARAMEX INDIA PVT", reference: null, bankAccountId: "acc2" }, rules);
    assert.equal(other?.id, "any");
  });

  it("ignores rules that are off or the other direction", () => {
    assert.equal(findRule({ day: "x", amount: -1, description: "SHIPMOZO", reference: null, bankAccountId: "acc1" }, rules), null);
    assert.equal(findRule({ day: "x", amount: 1, description: "ARAMEX REFUND", reference: null, bankAccountId: "acc1" }, rules), null);
  });

  it("suggests the telling word, not the bank's jargon", () => {
    assert.equal(suggestRuleText("NEFT DR-HDFC0001234-SHIPMOZO SERVICES-NETBANK"), "SHIPMOZO");
    assert.equal(suggestRuleText("IMPS-ARAMEX INDIA PVT LTD"), "ARAMEX");
  });
});

describe("Razorpay recon", () => {
  const raw = [
    { entity_id: "pay_1", type: "payment", amount: 100000, fee: 2360, tax: 360, credit: 97640, debit: 0, settlement_id: "setl_A", settlement_utr: "UTR1", created_at: 1798000000, settled_at: 1798200000, method: "upi" },
    { entity_id: "pay_2", type: "payment", amount: 50000, fee: 1180, tax: 180, credit: 48820, debit: 0, settlement_id: "setl_A", settlement_utr: "UTR1", created_at: 1798000500, settled_at: 1798200000 },
    { entity_id: "rfnd_1", type: "refund", amount: 10000, fee: 0, tax: 0, credit: 0, debit: 10000, settlement_id: "setl_A", created_at: 1798100000, settled_at: 1798200000 },
  ];

  it("turns paise into rupees and sums each settlement", () => {
    const items = raw.map((r) => mapReconItem(r)!);
    assert.equal(items[0].amount, 1000);
    assert.equal(items[0].fee, 23.6);
    const [s] = settlementsFromItems(items);
    assert.equal(s.id, "setl_A");
    assert.equal(s.amount, 976.4 + 488.2 - 100);
    assert.equal(s.fees, 35.4);
    assert.equal(s.tax, 5.4);
    assert.equal(s.utr, "UTR1");
  });
});
