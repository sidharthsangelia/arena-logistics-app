/**
 * Bulk invoice import: the pure derivation in lib/invoices/import/derive.ts.
 *
 * The fixtures are shaped after Delipack's November 2026 sheet, including the
 * faults measured in it: a rounded waybill, a vendor subtotal that counts hold
 * days as rupees, names written twice, and an undecided "1 Rs" column.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  DAMAGED_FLAG_KEY,
  DELIPACK_PROFILE,
  guessColumn,
  profileMatchScore,
  resolveColumns,
  suggestChargeLabel,
  type ImportAssignment,
  type ImportColumnConfig,
  type ImportRawRow,
} from "../lib/invoices/import/config";
import {
  applyMargin,
  cleanPartyName,
  deriveImport,
  readDate,
  readHub,
  readMoney,
  type DeriveInput,
} from "../lib/invoices/import/derive";

const decided1Rs = (role: "charge" | "unbilled"): ImportColumnConfig[] =>
  DELIPACK_PROFILE.columns.map((c) =>
    c.header === "1 Rs"
      ? role === "charge"
        ? { header: "1 Rs", role: "charge", label: "Handling charge" }
        : { header: "1 Rs", role: "unbilled" }
      : c,
  );

function row(sheetRow: number, over: Record<string, unknown> = {}): ImportRawRow {
  const base: Record<string, unknown> = {
    "Master Waybill": 22274715440654,
    "Count Of Boxes": 2,
    "Consignee Name": "SHAMURA PHARMA-, SHAMURA PHARMA",
    "Order ID": "Rapid-",
    LRN: 307818862 + sheetRow,
    "Pickup Date": "2026-11-12T14:25:00",
    "Delivered Date": "2026-11-19T15:46:33",
    "Origin Center": "Yamunanagar_Bilaspur_D (Haryana)",
    "Destination Center": "Lalpet_Kattumannarkoil1_D (Tamil Nadu)",
    "Origin city": "yamuna nagar",
    "Destination city": "lalpet",
    "Destination Pin": 608301,
    "Product Type": "Pre-paid",
    "Product Name": "Medicine",
    "Product Value": 7182,
    "COD amount": 0,
    "Billed Weight": 25.38,
    "Freight Charges": 291.87,
    "FSC Charges": 55.46,
    "Forward Freight (Frt + FSC)": 347.33,
    "RTO Freight (Frt + FSC)": 0,
    "Total Freight (Fwd + RTO)": 347.33,
    "ROV/Insurance": 75,
    "COD Charges": 0,
    "Waybill Charge": 75,
    "Fuel Hike": 11.67,
    "No. of Hold Days": 0,
    "Demurrage Charge": 0,
    "Sub Total": 509,
    "1 Rs": 25.38,
    "Taxable amount": 534.38,
    "Shipper Invoice No.": "LB-2493",
  };
  return { sheetRow, raw: { ...base, ...over } as ImportRawRow["raw"] };
}

const party = { id: "p1", legalName: "Rapid Pharma", gstin: null, stateCode: "06", deleted: false };

function input(over: Partial<DeriveInput> = {}): DeriveInput {
  const assignments: ImportAssignment[] = [
    { id: "a1", fromRow: 2, toRow: 100, billingPartyId: "p1", partyName: "Rapid Pharma", margins: [] },
  ];
  return {
    rows: [row(2)],
    columns: decided1Rs("charge"),
    keyHeader: "LRN",
    assignments,
    excludedRows: [],
    parties: { p1: party },
    alreadyBilled: {},
    issueDate: "2026-12-20T06:30:00.000Z",
    now: new Date("2026-12-20T08:00:00.000Z"),
    ...over,
  };
}

test("readers: money, dates, hubs and repeated names", () => {
  assert.equal(readMoney("₹ 1,234.50"), 1234.5);
  assert.equal(readMoney("-"), 0);
  assert.equal(readMoney(null), 0);
  assert.ok(Number.isNaN(readMoney("abc")));

  // Wall time in the sheet is India time: 18:47 on 13 Nov stays 13 Nov.
  assert.equal(readDate("2026-11-13T18:47:13"), "2026-11-13T13:17:13.000Z");
  assert.equal(readDate("05/10/2026"), "2026-10-04T18:30:00.000Z");
  assert.equal(readDate("not a date"), null);

  assert.deepEqual(readHub("Baddi_Barotiwala_L (Himachal Pradesh)"), {
    city: "Baddi",
    state: "Himachal Pradesh",
  });
  assert.equal(cleanPartyName("SUDARSHAN PHARMA, SUDARSHAN PHARMA"), "SUDARSHAN PHARMA");
  assert.equal(
    cleanPartyName("OMTECH PHARMACEUTICAL PVT.LTD, OMTECH PHARMACEUTICAL PVT LTD"),
    "OMTECH PHARMACEUTICAL PVT.LTD",
  );
  assert.equal(cleanPartyName("GURU VENKATA, RAGHAVENDRA PHARM"), "GURU VENKATA, RAGHAVENDRA PHARM");
});

test("markup: flat and percent, never on a zero charge", () => {
  assert.equal(applyMargin(500, { header: "x", kind: "FLAT", value: 1 }), 1);
  assert.equal(applyMargin(291.87, { header: "x", kind: "PERCENT", value: 2 }), 5.84);
  assert.equal(applyMargin(0, { header: "x", kind: "FLAT", value: 10 }), 0);
  assert.equal(applyMargin(100, undefined), 0);
});

test("a clean Delipack row becomes one invoice with merged fuel lines", () => {
  const out = deriveImport(
    input({
      assignments: [
        {
          id: "a1",
          fromRow: 2,
          toRow: 10,
          billingPartyId: "p1",
          partyName: "Rapid Pharma",
          margins: [
            { header: "Freight Charges", kind: "FLAT", value: 2 },
            { header: "Fuel Hike", kind: "FLAT", value: 1 },
          ],
        },
      ],
    }),
  );
  assert.deepEqual(out.blockers, []);
  assert.equal(out.ready, true);
  const r = out.rows[0]!;
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings, []);
  assert.equal(r.shipment.consignee, "SHAMURA PHARMA");
  assert.equal(r.shipment.origin, "Yamuna Nagar, Haryana");
  assert.equal(r.shipment.destination, "Lalpet, Tamil Nadu 608301");
  assert.equal(r.shipment.awb, "22274715440654");

  const fuel = r.charges.find((c) => c.label === "Fuel surcharge")!;
  assert.deepEqual(fuel.headers, ["FSC Charges", "Fuel Hike"]);
  assert.equal(fuel.cost, 67.13);
  assert.equal(fuel.margin, 1);
  assert.equal(r.charges.find((c) => c.label === "Freight")!.amount, 293.87);
  // Forward and Total Freight are totals: never billed.
  assert.equal(r.cost, 534.38);
  assert.equal(r.margin, 3);
  assert.equal(r.taxable, 537.38);

  // Zero amounts and the LRN print as details where they have something to say.
  assert.deepEqual(
    r.details.map((d) => d.label),
    ["LRN", "Delivered", "Payment", "Declared value"],
  );
  assert.equal(r.details[1]!.value, "19/11/26");
});

test("the undecided 1 Rs column blocks issue until somebody decides", () => {
  const out = deriveImport(input({ columns: DELIPACK_PROFILE.columns }));
  assert.equal(out.ready, false);
  assert.ok(out.blockers.some((b) => b.includes('"1 Rs"')));
  // Not billing it is a decision, and it unblocks without vendor-total noise.
  const unbilled = deriveImport(input({ columns: decided1Rs("unbilled") }));
  assert.equal(unbilled.ready, true);
  assert.deepEqual(unbilled.rows[0]!.warnings, []);
  assert.equal(unbilled.rows[0]!.cost, 509);
});

test("the vendor's hold-day subtotal bug shows as a warning, not a wrong bill", () => {
  const out = deriveImport(
    input({
      rows: [row(2, { "No. of Hold Days": 2, "Demurrage Charge": 200, "Sub Total": 711, "Taxable amount": 736.38 })],
    }),
  );
  const r = out.rows[0]!;
  assert.equal(r.cost, 734.38);
  assert.equal(r.warnings.length, 1);
  assert.match(r.warnings[0]!, /over by Rs\. 2\.00/);
  assert.equal(out.ready, true);
});

test("a waybill Excel rounded is dropped with a warning; LRN still identifies it", () => {
  const rows = [2, 3].map((n) =>
    row(n, { "Master Waybill": 22300000000000, [DAMAGED_FLAG_KEY]: "Master Waybill" }),
  );
  const out = deriveImport(input({ rows }));
  assert.equal(out.rows[0]!.shipment.awb, null);
  assert.match(out.rows[0]!.warnings[0]!, /rounded by Excel/);
  assert.equal(out.ready, true);
});

test("duplicates, earlier billing, gaps in ranges and exclusions", () => {
  const dup = deriveImport(input({ rows: [row(2, { LRN: 5 }), row(3, { LRN: 5 })] }));
  assert.equal(dup.counts.withErrors, 2);
  assert.equal(dup.ready, false);

  const billed = deriveImport(
    input({ alreadyBilled: { [String(307818862 + 2)]: "ARN112600040" } }),
  );
  assert.match(billed.rows[0]!.errors[0]!, /already billed on ARN112600040/);

  const gap = deriveImport(
    input({
      rows: [row(2), row(3), row(4)],
      assignments: [
        { id: "a", fromRow: 2, toRow: 2, billingPartyId: "p1", partyName: "x", margins: [] },
      ],
    }),
  );
  assert.equal(gap.counts.unassigned, 2);
  assert.ok(gap.blockers.some((b) => b.includes("2 rows have no customer")));

  const left = deriveImport(
    input({
      rows: [row(2), row(3), row(4)],
      assignments: [
        { id: "a", fromRow: 2, toRow: 2, billingPartyId: "p1", partyName: "x", margins: [] },
      ],
      excludedRows: [3, 4],
    }),
  );
  assert.equal(left.ready, true);
  assert.equal(left.counts.included, 1);
});

test("overlapping ranges and a missing customer block the batch", () => {
  const out = deriveImport(
    input({
      rows: [row(2), row(3)],
      assignments: [
        { id: "a", fromRow: 2, toRow: 3, billingPartyId: "p1", partyName: "x", margins: [] },
        { id: "b", fromRow: 3, toRow: 3, billingPartyId: "gone", partyName: "Old Co", margins: [] },
      ],
    }),
  );
  assert.ok(out.blockers.some((b) => b.includes("overlap")));
  assert.ok(out.blockers.some((b) => b.includes("Old Co")));
});

test("charge cells that are not numbers are errors, never zero", () => {
  const out = deriveImport(input({ rows: [row(2, { "ROV/Insurance": "seventy" })] }));
  assert.match(out.rows[0]!.errors[0]!, /not an amount/);
});

test("guessing columns a vendor has not sent before", () => {
  assert.equal(suggestChargeLabel("Fuel Hike"), "Fuel surcharge");
  assert.equal(suggestChargeLabel("ROV/Insurance"), "Insurance (ROV)");
  assert.equal(suggestChargeLabel("Waybill Charge"), "Docket charge");
  assert.equal(guessColumn("AWB No", 123).field, "awb");
  assert.equal(guessColumn("Taxable Amount", 10).role, "vendorTotal");
  assert.equal(guessColumn("Green Tax", 12).role, "charge");
  assert.equal(guessColumn("Mystery Fee", 12).role, "undecided");
  assert.equal(guessColumn("Zeta", 12).role, "undecided");
  assert.equal(guessColumn("Notes", "fragile").role, "ignore");

  const resolved = resolveColumns(
    ["lrn", "Freight Charges", "Brand New Column"],
    DELIPACK_PROFILE.columns,
    { "Brand New Column": 40 },
  );
  assert.equal(resolved[0]!.role, "detail");
  assert.equal(resolved[0]!.header, "lrn");
  assert.equal(resolved[2]!.role, "undecided");

  const headers = DELIPACK_PROFILE.columns.map((c) => c.header);
  assert.equal(profileMatchScore(headers, DELIPACK_PROFILE.columns), 1);
});

test("a future invoice date and a missing one both block", () => {
  assert.ok(deriveImport(input({ issueDate: null })).blockers.includes("Choose the invoice date."));
  assert.ok(
    deriveImport(input({ issueDate: "2027-01-10T00:00:00.000Z" })).blockers.some((b) =>
      b.includes("future"),
    ),
  );
});
