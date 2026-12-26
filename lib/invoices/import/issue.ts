/**
 * lib/invoices/import/issue.ts
 *
 * Builds the database rows for every invoice in an import batch.
 *
 * Each invoice is built through buildManualInvoiceDocument, the same function
 * the one-at-a-time builder issues through, fed an in-memory invoice shaped
 * exactly like a stored one. So an imported invoice's money, snapshots and tax
 * split are computed by the same code and checked by the same invariants as a
 * hand-made one, and a correction later treats it like any other.
 *
 * Nothing here touches the database. The action reserves the numbers and
 * writes these rows in one transaction.
 */

import "server-only";

import { randomUUID } from "node:crypto";

import {
  ManualInvoiceDocType,
  ManualInvoiceStatus,
  ManualTaxType,
  Prisma,
  ShipmentMode,
  TaxMode,
  type BillingParty,
} from "@/generated/prisma";

import { dueDateFor } from "../manual/config";
import {
  buildManualInvoiceDocument,
  type ManualInvoiceWithRows,
} from "../manual/build";
import { formatInvoiceNumber, prefixFor } from "../tax/numbering";
import { IMPORT_GST_PERCENT, IMPORT_SAC_CODE } from "./config";
import type { DerivedRow } from "./derive";

export interface ImportIssueContext {
  batchId: string;
  profileId: string;
  issueDate: Date;
  paymentTerms: string | null;
  financialYear: string;
  firstSequence: number;
  parties: Map<string, BillingParty>;
  actor: { id: string; name: string | null };
}

export interface ImportIssueRows {
  invoices: Prisma.ManualInvoiceCreateManyInput[];
  consignments: Prisma.ManualInvoiceConsignmentCreateManyInput[];
  charges: Prisma.ManualInvoiceChargeCreateManyInput[];
  shipments: Prisma.InvoiceImportShipmentCreateManyInput[];
  total: number;
  taxable: number;
  cost: number;
  margin: number;
}

const json = (v: unknown) => v as Prisma.InputJsonValue;

/**
 * `rows` must be the batch's included rows in sheet order, already derived and
 * free of errors. The first gets `firstSequence`, the next one more, and so on.
 */
export function buildImportRows(rows: DerivedRow[], ctx: ImportIssueContext): ImportIssueRows {
  const out: ImportIssueRows = {
    invoices: [],
    consignments: [],
    charges: [],
    shipments: [],
    total: 0,
    taxable: 0,
    cost: 0,
    margin: 0,
  };
  const dueDate = dueDateFor(ctx.paymentTerms, ctx.issueDate);
  const now = new Date();

  rows.forEach((row, index) => {
    const party = row.billingPartyId ? ctx.parties.get(row.billingPartyId) : undefined;
    if (!party || !row.key) {
      // deriveImport blocks both, so reaching here is a bug, not a user error.
      throw new Error(`Row ${row.sheetRow} reached issue without a customer or key.`);
    }

    const sequence = ctx.firstSequence + index;
    const invoiceNumber = formatInvoiceNumber(prefixFor(false), ctx.issueDate, sequence);
    const invoiceId = randomUUID();
    const consignmentId = randomUUID();
    const s = row.shipment;

    const consignment = {
      id: consignmentId,
      invoiceId,
      sortOrder: 0,
      awbNumber: s.awb,
      mawbNumber: null,
      trackingNumber: null,
      bookingDate: s.bookingDate ? new Date(s.bookingDate) : null,
      pickupDate: s.pickupDate ? new Date(s.pickupDate) : null,
      origin: s.origin,
      originPostalCode: s.originPin,
      originCity: s.originCity,
      originState: s.originState,
      originCountry: "India",
      destination: s.destination,
      destinationPostalCode: s.destinationPin,
      destinationCity: s.destinationCity,
      destinationState: s.destinationState,
      destinationCountry: "India",
      serviceType: s.serviceType,
      productType: null,
      parcelType: null,
      shipMode: null,
      originPort: null,
      destinationPort: null,
      flightNumber: null,
      airlineName: null,
      forwarderName: null,
      subAgent: null,
      pieces: s.pieces,
      grossWeightKg: s.grossWeightKg,
      chargeableWeightKg: s.chargeableWeightKg,
      boxCount: null,
      palletCount: null,
      cartonCount: null,
      goodsDescription: s.goods?.slice(0, 500) ?? null,
      hsnCode: null,
      particulars: null,
      exportInvoiceNo: s.shipperInvoiceNo?.slice(0, 60) ?? null,
      referenceNo: s.orderId?.slice(0, 60) ?? null,
      shipperName: s.shipper?.slice(0, 200) ?? null,
      consigneeName: s.consignee?.slice(0, 200) ?? null,
      containerNumber: null,
      jobNumber: null,
      customFields: row.details.length > 0 ? row.details : null,
      notes: null,
    };

    const charges = row.charges.map((c, i) => ({
      id: randomUUID(),
      consignmentId,
      sortOrder: i,
      chargeTypeId: null,
      label: c.label,
      sacCode: IMPORT_SAC_CODE,
      rate: c.amount,
      quantity: 1,
      amount: c.amount,
      discount: 0,
      ratePercent: IMPORT_GST_PERCENT,
      reimbursement: false,
      taxType: ManualTaxType.TAXABLE,
      notes: null,
    }));

    // The invoice as a stored one would read back, so the shared builder can
    // derive the document exactly as it does on the one-at-a-time issue path.
    const draft = {
      id: invoiceId,
      invoiceNumber: null,
      financialYear: null,
      docType: ManualInvoiceDocType.TAX_INVOICE,
      relatedInvoiceId: null,
      relatedInvoice: null,
      billingPartyId: party.id,
      billingParty: party,
      orgId: party.orgId,
      status: ManualInvoiceStatus.DRAFT,
      mode: ShipmentMode.DOMESTIC,
      csbCategory: null,
      issueDate: ctx.issueDate,
      dueDate,
      paymentTerms: ctx.paymentTerms,
      reference: null,
      taxMode: TaxMode.EXCLUSIVE,
      reverseCharge: false,
      showSacCode: true,
      placeOfSupplyCode: null,
      placeOfSupplyName: null,
      currency: "INR",
      taxNote: null,
      irn: null,
      irnAckNo: null,
      irnAckDate: null,
      irnQrData: null,
      notes: null,
      termsOverride: null,
      consignments: [{ ...consignment, charges }],
    } as unknown as ManualInvoiceWithRows;

    const { data, money } = buildManualInvoiceDocument(draft, { invoiceNumber });

    out.invoices.push({
      id: invoiceId,
      invoiceNumber,
      financialYear: ctx.financialYear,
      docType: ManualInvoiceDocType.TAX_INVOICE,
      billingPartyId: party.id,
      orgId: party.orgId,
      status: ManualInvoiceStatus.ISSUED,
      mode: ShipmentMode.DOMESTIC,
      issueDate: ctx.issueDate,
      dueDate,
      paymentTerms: ctx.paymentTerms,
      taxMode: TaxMode.EXCLUSIVE,
      reverseCharge: false,
      showSacCode: true,
      placeOfSupplyCode: data.placeOfSupplyCode,
      placeOfSupplyName: data.placeOfSupplyName,
      currency: "INR",
      taxableValue: money.taxableValue,
      cgstAmount: money.cgstAmount,
      sgstAmount: money.sgstAmount,
      igstAmount: money.igstAmount,
      totalTax: money.totalTax,
      reimbursements: money.reimbursements,
      total: money.total,
      taxNote: data.taxNote,
      sellerSnapshot: json(data.seller),
      buyerSnapshot: json(data.buyer),
      consignmentSnapshot: json(data.consignments),
      lineItems: json(data.lineItems),
      issuedAt: now,
      createdById: ctx.actor.id,
      createdByName: ctx.actor.name,
      importBatchId: ctx.batchId,
      importSheetRow: row.sheetRow,
      importSequence: sequence,
    });

    out.consignments.push({
      ...consignment,
      customFields: consignment.customFields ? json(consignment.customFields) : Prisma.JsonNull,
    });
    out.charges.push(...charges);
    out.shipments.push({
      profileId: ctx.profileId,
      shipmentKey: row.key,
      batchId: ctx.batchId,
      invoiceId,
      costTotal: row.cost,
      marginTotal: row.margin,
      breakdown: json(
        row.charges.map((c) => ({
          label: c.label,
          headers: c.headers,
          cost: c.cost,
          margin: c.margin,
          amount: c.amount,
        })),
      ),
    });

    out.total += money.total;
    out.taxable += money.taxableValue;
    out.cost += row.cost;
    out.margin += row.margin;
  });

  const r2 = (n: number) => Math.round(n * 100) / 100;
  out.total = r2(out.total);
  out.taxable = r2(out.taxable);
  out.cost = r2(out.cost);
  out.margin = r2(out.margin);
  return out;
}
