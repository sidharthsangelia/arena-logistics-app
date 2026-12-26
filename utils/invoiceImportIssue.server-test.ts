/**
 * Bulk import, issue side: derived rows become ManualInvoice rows through the
 * same document builder and money invariants as a hand-made invoice. No
 * database: buildImportRows is pure apart from reading the issuer config.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import type { BillingParty } from "../generated/prisma";
import { DELIPACK_PROFILE, type ImportRawRow } from "../lib/invoices/import/config";
import { deriveImport } from "../lib/invoices/import/derive";
import { buildImportRows } from "../lib/invoices/import/issue";

function party(id: string, stateCode: string, gstin: string | null): BillingParty {
  return {
    id,
    kind: "BUSINESS",
    legalName: `Customer ${id}`,
    tradeName: null,
    customerCode: null,
    gstin,
    pan: null,
    cin: null,
    contactName: null,
    email: null,
    phone: null,
    addressLine1: "1 Test Road",
    addressLine2: null,
    city: "Test City",
    state: null,
    stateCode,
    postalCode: "122001",
    country: "India",
    notes: null,
    orgId: null,
    clientId: null,
    defaults: null,
    createdById: null,
    createdByName: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
  } as BillingParty;
}

function row(sheetRow: number, lrn: number): ImportRawRow {
  return {
    sheetRow,
    raw: {
      "Master Waybill": 22274715440000 + sheetRow,
      "Count Of Boxes": 3,
      "Consignee Name": "AHMAD PHARMACY, AHMAD PHARMACY",
      "Order ID": "AHMAD PHARMACY/RAPID",
      LRN: lrn,
      "Pickup Date": "2026-11-14T09:42:01",
      "Origin Center": "Yamunanagar_Bilaspur_D (Haryana)",
      "Destination Center": "Ballia_Sikandarpur_D (Uttar Pradesh)",
      "Origin city": "yamuna nagar",
      "Destination city": "sikandarpur",
      "Destination Pin": 221715,
      "Product Type": "Pre-paid",
      "Product Name": "MEDICINE",
      "Billed Weight": 44.9,
      "Freight Charges": 353.81,
      "FSC Charges": 67.22,
      "ROV/Insurance": 75,
      "Waybill Charge": 75,
      "Fuel Hike": 14.15,
      "1 Rs": 44.9,
      "Taxable amount": 630.08,
    },
  };
}

test("imported rows build into numbered, self-consistent invoices", () => {
  const columns = DELIPACK_PROFILE.columns.map((c) =>
    c.header === "1 Rs" ? { header: "1 Rs", role: "unbilled" as const } : c,
  );
  const derived = deriveImport({
    rows: [row(2, 111), row(3, 222), row(4, 333)],
    columns,
    keyHeader: "LRN",
    assignments: [
      {
        id: "a",
        fromRow: 2,
        toRow: 3,
        billingPartyId: "hr",
        partyName: "HR",
        margins: [{ header: "Freight Charges", kind: "PERCENT", value: 10 }],
      },
      { id: "b", fromRow: 4, toRow: 4, billingPartyId: "up", partyName: "UP", margins: [] },
    ],
    excludedRows: [],
    parties: {
      hr: { id: "hr", legalName: "HR", gstin: null, stateCode: "06", deleted: false },
      up: { id: "up", legalName: "UP", gstin: "09AAACU1234F1Z5", stateCode: "09", deleted: false },
    },
    alreadyBilled: {},
    issueDate: "2026-12-20T00:00:00.000Z",
    now: new Date("2026-12-20T10:00:00.000Z"),
  });
  assert.equal(derived.ready, true, derived.blockers.join("; "));

  const built = buildImportRows(
    derived.rows.filter((r) => !r.excluded),
    {
      batchId: "batch1",
      profileId: "prof1",
      issueDate: new Date("2026-12-20T00:00:00.000Z"),
      paymentTerms: "NET_30",
      financialYear: "26-27",
      firstSequence: 481,
      parties: new Map([
        ["hr", party("hr", "06", null)],
        ["up", party("up", "09", "09AAACU1234F1Z5")],
      ]),
      actor: { id: "user1", name: "Admin" },
    },
  );

  assert.equal(built.invoices.length, 3);
  assert.deepEqual(
    built.invoices.map((i) => i.invoiceNumber),
    ["ARN122600481", "ARN122600482", "ARN122600483"],
  );
  assert.deepEqual(built.invoices.map((i) => i.importSequence), [481, 482, 483]);
  assert.equal(built.consignments.length, 3);
  assert.equal(built.shipments.length, 3);
  assert.deepEqual(built.shipments.map((s) => s.shipmentKey), ["111", "222", "333"]);

  // Freight 353.81 + 10% = 389.19; FSC + Fuel Hike merge; docket and ROV pass at cost.
  const first = built.invoices[0]!;
  assert.equal(Number(first.taxableValue), 389.19 + 81.37 + 75 + 75);
  assert.equal(Number(first.taxableValue), derived.rows[0]!.taxable);
  assert.equal(Number(first.total), Number(first.taxableValue) + Number(first.totalTax));

  // The customer's state decides the tax heads, through the shared builder.
  const issuerState = String(process.env.INVOICE_ISSUER_STATE_CODE ?? "");
  const up = built.invoices[2]!;
  if (issuerState && issuerState !== "09") {
    assert.ok(Number(up.igstAmount) > 0);
    assert.equal(Number(up.cgstAmount), 0);
  }

  // One charge line per printed name, every one taxable at 18%.
  const firstCharges = built.charges.filter((c) => c.consignmentId === built.consignments[0]!.id);
  assert.deepEqual(
    firstCharges.map((c) => c.label),
    ["Freight", "Fuel surcharge", "Insurance (ROV)", "Docket charge"],
  );
  assert.ok(firstCharges.every((c) => Number(c.ratePercent) === 18 && c.taxType === "TAXABLE"));

  // Markup is on the record, not just in the price.
  assert.equal(Number(built.shipments[0]!.marginTotal), 35.38);
  assert.equal(built.margin, 70.76);
});
