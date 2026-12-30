/**
 * utils/ledgerVendorBills.test.ts
 *
 * The admin ledger's vendor bill rules (docs/adminLedger.md section 6) and how
 * a matched bill changes a shipment's margin. A wrong rule here either posts a
 * bad bill silently or floods the Inbox, so each is pinned.
 *
 * Run: node --import tsx --test "utils/*.test.ts"
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  checksPass,
  guessSheetMapping,
  judgeLine,
  linesFromSheet,
  mergeSameAwb,
  normaliseAwb,
  parsePastedLines,
  runBillChecks,
  settleOldestFirst,
  withinVariance,
} from "../lib/ledger/vendorBills/rules";
import { shipmentPnl, totalsOf, type ShipmentPnlInput } from "../lib/ledger/pnl";

describe("variance", () => {
  it("accepts within Rs 20 or within 2%, whichever is kinder", () => {
    assert.equal(withinVariance(319, 300), true); // Rs 19
    assert.equal(withinVariance(321, 300), false); // Rs 21 and 7%
    assert.equal(withinVariance(20_390, 20_000), true); // Rs 390 but 1.95%
    assert.equal(withinVariance(20_500, 20_000), false); // 2.5%
    assert.equal(withinVariance(280, 300), true); // below expected, still within Rs 20
  });

  it("judges lines", () => {
    assert.equal(judgeLine({ found: false, duplicate: false, billType: "INVOICE", taxable: 1, expected: null }).status, "UNMATCHED");
    assert.equal(judgeLine({ found: true, duplicate: true, billType: "INVOICE", taxable: 1, expected: 1 }).status, "DUPLICATE");
    assert.equal(judgeLine({ found: true, duplicate: false, billType: "CREDIT_NOTE", taxable: 900, expected: 100 }).status, "MATCHED");
    const d = judgeLine({ found: true, duplicate: false, billType: "INVOICE", taxable: 400, expected: 300 });
    assert.equal(d.status, "DISPUTE");
    assert.equal(d.variance, 100);
  });

  it("compares waybills without spaces, dashes or case", () => {
    assert.equal(normaliseAwb(" 2227-4715 447713 "), "22274715447713");
    assert.equal(normaliseAwb("ab12"), "AB12");
  });
});

describe("bill checks", () => {
  const header = { taxableTotal: 1000, gstTotal: 180, billTotal: 1180 };
  const ok = [
    { taxable: 600, gst: 108, total: 708, status: "AUTO_ACCEPTED" as const },
    { taxable: 400, gst: 72, total: 472, status: "DISPUTE" as const },
  ];

  it("a bill whose lines add up posts, even with a dispute", () => {
    assert.equal(checksPass(runBillChecks(header, ok)), true);
  });

  it("lines that miss the typed total hold the bill", () => {
    const c = runBillChecks(header, [ok[0]]);
    assert.equal(checksPass(c), false);
    assert.equal(c.find((x) => x.key === "taxable")?.ok, false);
  });

  it("an unknown AWB or a repeat holds the bill", () => {
    assert.equal(checksPass(runBillChecks(header, [ok[0], { ...ok[1], status: "UNMATCHED" }])), false);
    assert.equal(checksPass(runBillChecks(header, [ok[0], { ...ok[1], status: "DUPLICATE" }])), false);
  });

  it("ignored lines still count toward the printed total", () => {
    assert.equal(checksPass(runBillChecks(header, [ok[0], { ...ok[1], status: "IGNORED" }])), true);
  });

  it("an odd GST rate only warns", () => {
    const c = runBillChecks({ taxableTotal: 1000, gstTotal: 50, billTotal: 1050 }, [
      { taxable: 1000, gst: 50, total: 1050, status: "AUTO_ACCEPTED" },
    ]);
    assert.equal(c.find((x) => x.key === "gstRate")?.ok, false);
    assert.equal(checksPass(c), true);
  });

  it("allows Rs 1 for rounding", () => {
    assert.equal(checksPass(runBillChecks({ taxableTotal: 1000.6, gstTotal: 180, billTotal: 1180.6 }, ok)), true);
  });
});

describe("readers without AI", () => {
  it("reads pasted lines from Excel, skipping a header", () => {
    const { lines, errors } = parsePastedLines("AWB\tTaxable\tGST\tTotal\n123\t1,000.50\t180.09\t1180.59\n456\t200\t36\n\n789,x,1,2");
    assert.equal(lines.length, 2);
    assert.equal(lines[0].taxable, 1000.5);
    assert.equal(lines[1].total, 236);
    assert.equal(errors.length, 1);
  });

  it("guesses the Delipack statement's columns", () => {
    const m = guessSheetMapping(["Master Waybill", "Invoice Number(s)", "Freight Charges", "Sub Total", "1 Rs", "Taxable amount", "IGST", "Total Amount"]);
    assert.deepEqual(m, { awb: "Master Waybill", taxable: "Taxable amount", gst: ["IGST"], total: "Total Amount" });
  });

  it("adds CGST and SGST together", () => {
    const m = guessSheetMapping(["AWB No", "Taxable Value", "CGST", "SGST", "Grand Total"])!;
    assert.deepEqual(m.gst, ["CGST", "SGST"]);
    const { lines } = linesFromSheet(
      [
        { sheetRow: 2, raw: { "AWB No": "A1", "Taxable Value": 100, CGST: 9, SGST: 9, "Grand Total": 118 } },
        { sheetRow: 3, raw: { "AWB No": "", "Taxable Value": 999, CGST: 0, SGST: 0, "Grand Total": 999 } },
      ],
      m,
    );
    assert.equal(lines.length, 1);
    assert.equal(lines[0].gst, 18);
  });

  it("carries the bulk import's key column so off-platform lines can match", () => {
    const m = guessSheetMapping(["Master Waybill", "LRN", "Taxable amount", "IGST", "Total Amount"])!;
    const { lines } = linesFromSheet(
      [{ sheetRow: 2, raw: { "Master Waybill": "2227", LRN: 2993, "Taxable amount": 100, IGST: 18, "Total Amount": 118 } }],
      m,
      ["LRN"],
    );
    assert.deepEqual(lines[0].altKeys, ["2993"]);
  });

  it("one AWB on several rows becomes one line", () => {
    const merged = mergeSameAwb([
      { lineNo: 1, awb: "a1", taxable: 100, gst: 18, total: 118 },
      { lineNo: 2, awb: "A1", taxable: 20, gst: 3.6, total: 23.6 },
      { lineNo: 3, awb: "B2", taxable: 5, gst: 0, total: 5 },
    ]);
    assert.equal(merged.length, 2);
    assert.equal(merged[0].taxable, 120);
    assert.equal(merged[0].awb, "A1");
  });
});

describe("settling credit bills", () => {
  it("payments and credit notes settle the oldest bills first", () => {
    const s = settleOldestFirst(
      [
        { id: "new", date: 3, total: 500, type: "INVOICE" },
        { id: "old", date: 1, total: 300, type: "INVOICE" },
        { id: "cn", date: 2, total: 100, type: "CREDIT_NOTE" },
      ],
      350,
    );
    assert.deepEqual(s.get("old"), { paid: 300, outstanding: 0 });
    assert.deepEqual(s.get("new"), { paid: 150, outstanding: 350 });
    assert.equal(s.has("cn"), false);
  });
});

describe("margin once billed", () => {
  const base: ShipmentPnlInput = {
    id: "s1",
    shipmentNumber: "ARN1",
    awb: null,
    bookedAt: new Date("2026-12-10T06:00:00Z"),
    mode: "INTERNATIONAL",
    cancelled: false,
    customerKey: "org:o1",
    customerName: "Acme",
    customerKind: "STANDARD",
    vendorKey: "aramex",
    vendorName: "Aramex",
    firstMileVendorKey: "shipmozo",
    firstMileVendorName: "Shipmozo",
    destinationKey: "country:us",
    destinationName: "United States",
    gstRatePercent: 18,
    quotedTotal: 1475,
    firstMileCharge: 295,
    netPayable: null,
    markupPercent: 25,
    estimatedVendorCost: 1000,
    estimatedFirstMileCost: 200,
    invoiceTaxable: null,
    invoiceTax: null,
  };

  it("stays estimated until every leg is billed", () => {
    const r = shipmentPnl({ ...base, billedMain: 1100 });
    assert.equal(r.state, "ESTIMATED");
    assert.equal(r.cost, 1300);
  });

  it("is billed once both legs are", () => {
    const r = shipmentPnl({ ...base, billedMain: 1100, billedFirstMile: 180 });
    assert.equal(r.state, "BILLED");
    assert.equal(r.costSource, "BILL");
    assert.equal(r.margin, 1500 - 1280);
    assert.equal(totalsOf([r]).estimatedSharePct, 0);
  });

  it("shows a dispute", () => {
    assert.equal(shipmentPnl({ ...base, billedMain: 1500, billedFirstMile: 200, hasDispute: true }).state, "DISPUTE");
  });

  it("a cancellation fee is a loss on a cancelled booking", () => {
    const r = shipmentPnl({ ...base, cancelled: true, billedMain: 150 });
    assert.equal(r.margin, -150);
    assert.equal(r.isLoss, true);
    const t = totalsOf([r]);
    assert.equal(t.margin, -150);
    assert.equal(t.revenue, 0);
  });
});
