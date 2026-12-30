/**
 * utils/ledger.test.ts
 *
 * The admin ledger's money rules (docs/adminLedger.md). A wrong number here is
 * quiet: the overview still renders, it just tells the boss Arena is making
 * money it is not. So the maths is pinned case by case.
 *
 * Run: node --import tsx --test "utils/*.test.ts"
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { estimateVendorCostExGst, exGst } from "../lib/ledger/money";
import { groupBy, manualPnl, shipmentPnl, totalsOf, type ShipmentPnlInput } from "../lib/ledger/pnl";
import {
  addMonthKey,
  financialYearStart,
  istDayKey,
  istMonthKey,
  istMonthStart,
  lastWeekRange,
} from "../lib/ledger/dates";
import { filterSales, pageSales, parseSalesParams, rangeOf, salesParamsToSearch } from "../lib/ledger/sales";
import { hashPin, makeUnlockToken, readUnlockToken, verifyPin } from "../lib/ledger/pin";

function ship(over: Partial<ShipmentPnlInput> = {}): ShipmentPnlInput {
  return {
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
    firstMileVendorKey: null,
    firstMileVendorName: null,
    destinationKey: "country:us",
    destinationName: "United States",
    gstRatePercent: 18,
    quotedTotal: 1180 * 1.25, // vendor 1180 incl GST, 25% markup
    firstMileCharge: 0,
    netPayable: null,
    markupPercent: 25,
    estimatedVendorCost: null,
    estimatedFirstMileCost: null,
    invoiceTaxable: null,
    invoiceTax: null,
    ...over,
  };
}

describe("money", () => {
  it("takes GST out of a tax inclusive amount", () => {
    assert.equal(exGst(1180, 18), 1000);
    assert.equal(exGst(500, 0), 500);
  });

  it("works the vendor price back out of a marked up quote", () => {
    assert.equal(estimateVendorCostExGst(1475, 25, 18), 1000);
    assert.equal(estimateVendorCostExGst(1180, 0, 18), 1000);
  });

  it("refuses to guess when the markup is unknown", () => {
    assert.equal(estimateVendorCostExGst(1475, null, 18), null);
  });
});

describe("shipment P&L", () => {
  it("margin is revenue minus cost, both without GST", () => {
    const r = shipmentPnl(ship());
    assert.equal(r.revenue, 1250);
    assert.equal(r.cost, 1000);
    assert.equal(r.margin, 250);
    assert.equal(r.marginPct, 20);
    assert.equal(r.state, "ESTIMATED");
    assert.equal(r.costSource, "FORMULA");
  });

  it("prefers the cost frozen at booking over the formula", () => {
    const r = shipmentPnl(ship({ estimatedVendorCost: 900 }));
    assert.equal(r.cost, 900);
    assert.equal(r.costSource, "BOOKING");
  });

  it("prefers the tax invoice's taxable value for revenue", () => {
    const r = shipmentPnl(ship({ invoiceTaxable: 1240, invoiceTax: 223.2 }));
    assert.equal(r.revenue, 1240);
    assert.equal(r.gst, 223.2);
  });

  it("a discount lowers revenue and can make a loss", () => {
    // Paid 1100 incl GST against a vendor cost of 1000 ex GST.
    const r = shipmentPnl(ship({ netPayable: 1100 }));
    assert.equal(r.discount, 375);
    assert.equal(r.revenue, 932.2);
    assert.equal(r.isLoss, true);
  });

  it("door pickup becomes a second leg with its own cost", () => {
    const r = shipmentPnl(
      ship({
        firstMileCharge: 236 * 1.25,
        firstMileVendorKey: "shipmozo",
        firstMileVendorName: "Shipmozo",
      }),
    );
    assert.equal(r.legs.length, 2);
    assert.equal(r.costFirstMile, 200);
    assert.equal(r.revenueFirstMile, 250);
    assert.equal(r.revenueMain, 1250);
    assert.equal(r.margin, 300);
  });

  it("a cancelled booking counts nothing", () => {
    const r = shipmentPnl(ship({ cancelled: true }));
    assert.equal(r.revenue, 0);
    assert.equal(r.margin, 0);
    assert.equal(r.state, "CANCELLED");
  });

  it("no markup on record means no cost, left out of margin", () => {
    const r = shipmentPnl(ship({ markupPercent: null }));
    assert.equal(r.state, "NO_COST");
    assert.equal(r.margin, null);
    const t = totalsOf([r, shipmentPnl(ship({ id: "s2" }))]);
    assert.equal(t.revenueNoCost, 1250);
    assert.equal(t.margin, 250);
    assert.equal(t.marginPct, 20);
  });
});

describe("manual invoice P&L", () => {
  it("a bulk import's cost is billed, not estimated", () => {
    const r = manualPnl({
      id: "m1",
      invoiceNumber: "ARN12260001",
      issuedAt: new Date("2026-12-05T06:00:00Z"),
      mode: "DOMESTIC",
      creditNote: false,
      customerKey: "party:p1",
      customerName: "Beta",
      customerKind: "BILLING_ONLY",
      taxableValue: 1000,
      totalTax: 180,
      importCost: 800,
      importVendorName: "Delipack",
    });
    assert.equal(r.margin, 200);
    assert.equal(r.state, "BILLED");
    assert.equal(r.businessLine, "OFF_PLATFORM");
  });

  it("a credit note counts against revenue", () => {
    const r = manualPnl({
      id: "m2",
      invoiceNumber: "CN1",
      issuedAt: new Date(),
      mode: "DOMESTIC",
      creditNote: true,
      customerKey: "party:p1",
      customerName: "Beta",
      customerKind: "BILLING_ONLY",
      taxableValue: 100,
      totalTax: 18,
      importCost: null,
      importVendorName: null,
    });
    assert.equal(r.revenue, -100);
    assert.equal(r.state, "NO_COST");
  });
});

describe("roll-ups", () => {
  it("splits door pickup into its own business line and vendor", () => {
    const rows = [
      shipmentPnl(ship({ firstMileCharge: 295, firstMileVendorKey: "shipmozo", firstMileVendorName: "Shipmozo" })),
    ];
    const lines = groupBy(rows, "businessLine").map((g) => g.key).sort();
    assert.deepEqual(lines, ["FIRST_MILE", "INTERNATIONAL"]);
    const vendors = groupBy(rows, "vendor").map((g) => g.key).sort();
    assert.deepEqual(vendors, ["aramex", "shipmozo"]);
    const customers = groupBy(rows, "customer");
    assert.equal(customers.length, 1);
    assert.equal(customers[0].margin, 300);
  });

  it("reports the share still on estimated cost", () => {
    const t = totalsOf([shipmentPnl(ship())]);
    assert.equal(t.estimatedSharePct, 100);
  });
});

describe("IST dates", () => {
  it("a booking just after midnight IST belongs to the new month", () => {
    // 00:30 IST on 1 Dec is 19:00 UTC on 30 Nov.
    assert.equal(istMonthKey(new Date("2026-11-30T19:00:00Z")), "2026-12");
    assert.equal(istMonthStart("2026-12").toISOString(), "2026-11-30T18:30:00.000Z");
  });

  it("month arithmetic crosses years", () => {
    assert.equal(addMonthKey("2026-12", 1), "2027-01");
    assert.equal(addMonthKey("2027-01", -2), "2026-11");
  });

  it("financial year starts on 1 April IST", () => {
    assert.equal(istDayKey(financialYearStart(new Date("2027-02-01T00:00:00Z"))), "2026-04-01");
    assert.equal(istDayKey(financialYearStart(new Date("2026-04-02T00:00:00Z"))), "2026-04-01");
  });

  it("last week is the Monday to Monday before this one", () => {
    // Monday 28 Dec 2026, 09:00 IST.
    const { from, to } = lastWeekRange(new Date("2026-12-28T03:30:00Z"));
    assert.equal(istDayKey(from), "2026-12-21");
    assert.equal(istDayKey(to), "2026-12-28");
    // Sunday 27 Dec 2026, late evening IST, still the same week.
    const sun = lastWeekRange(new Date("2026-12-27T17:00:00Z"));
    assert.equal(istDayKey(sun.from), "2026-12-14");
  });
});

describe("sales params", () => {
  const now = new Date("2026-12-26T06:00:00Z");

  it("defaults to this month so far", () => {
    const p = parseSalesParams(new URLSearchParams(), now);
    assert.equal(p.from, "2026-12-01");
    assert.equal(p.to, "2026-12-26");
  });

  it("round-trips through the URL and ignores junk", () => {
    const p = parseSalesParams(new URLSearchParams("line=DOMESTIC&state=LOSS&sort=margin&dir=asc&pageSize=999&line2=x"), now);
    assert.equal(p.line, "DOMESTIC");
    assert.equal(p.state, "LOSS");
    assert.equal(p.pageSize, 25);
    const again = parseSalesParams(salesParamsToSearch(p), now);
    assert.deepEqual(again, p);
  });

  it("a range covers both end days in IST", () => {
    const { from, to } = rangeOf({ from: "2026-12-01", to: "2026-12-01" });
    assert.equal(to.getTime() - from.getTime(), 86_400_000);
  });

  it("filters by loss and by search", () => {
    const rows = [shipmentPnl(ship()), shipmentPnl(ship({ id: "s2", shipmentNumber: "ARN2", netPayable: 1100 }))];
    const p = parseSalesParams(new URLSearchParams("state=LOSS"), now);
    assert.deepEqual(filterSales(rows, p).map((r) => r.id), ["s2"]);
    const q = parseSalesParams(new URLSearchParams("q=arn1"), now);
    assert.deepEqual(filterSales(rows, q).map((r) => r.id), ["s1"]);
    const page = pageSales(rows, parseSalesParams(new URLSearchParams("sort=margin&dir=asc"), now));
    assert.equal(page.rows[0].id, "s2");
    assert.equal(page.totals.count, 2);
  });
});

describe("ledger PIN", () => {
  const pinHash = hashPin("482913");
  const secret = "x".repeat(40);

  it("verifies the right PIN only", () => {
    assert.equal(verifyPin("482913", pinHash), true);
    assert.equal(verifyPin("482914", pinHash), false);
    assert.equal(verifyPin("48291", pinHash), false);
    assert.equal(verifyPin("482913", "garbage"), false);
  });

  it("an unlock token is bound to user, expiry, PIN and secret", () => {
    const now = Date.now();
    const token = makeUnlockToken({ userId: "user_a", expiresAt: now + 1000, pinHash, secret });
    assert.equal(readUnlockToken(token, { userId: "user_a", pinHash, secret, now }), true);
    assert.equal(readUnlockToken(token, { userId: "user_b", pinHash, secret, now }), false);
    assert.equal(readUnlockToken(token, { userId: "user_a", pinHash, secret, now: now + 2000 }), false);
    assert.equal(readUnlockToken(token, { userId: "user_a", pinHash: hashPin("111111"), secret, now }), false);
    assert.equal(readUnlockToken(token, { userId: "user_a", pinHash, secret: "y".repeat(40), now }), false);
    const forged = token.replace(/\.\d+\./, `.${now + 10_000_000}.`);
    assert.equal(readUnlockToken(forged, { userId: "user_a", pinHash, secret, now }), false);
  });
});
