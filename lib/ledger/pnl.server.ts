/**
 * lib/ledger/pnl.server.ts
 *
 * Loads every sale in a date range and turns it into P&L rows with the pure
 * rules in pnl.ts. Reads the existing money tables directly; the ledger keeps
 * no copy of them (docs/adminLedger.md section 3).
 *
 * ── WHICH DATE ──────────────────────────────────────────────────────────────
 * A shipment counts in the month it was booked (Shipment.bookedAt), which is
 * also the tax point on its booking invoice. A manual invoice counts in the
 * month it was issued (ManualInvoice.issueDate).
 *
 * ── VOLUME ──────────────────────────────────────────────────────────────────
 * 500 to 1,500 sales a month, so a month is a few thousand rows with a narrow
 * select and a year is under 20,000. Grouped in memory, as the rewards report
 * does. If the overview ever gets slow, measure first, then add a monthly
 * summary table (plan section 3).
 *
 * Callers are responsible for requireLedgerAccess(); these functions do no
 * authorisation of their own so they can serve the weekly email job too.
 */

import "server-only";

import { prisma } from "@/utils/db";
import {
  ManualInvoiceDocType,
  ManualInvoiceStatus,
  ShipmentMode,
  ShipmentStatus,
  TaxDocType,
  VendorBillLeg,
  VendorBillLineStatus,
  VendorBillStatus,
  VendorBillType,
} from "@/generated/prisma";
import { taxTreatmentFor } from "@/lib/invoices/tax/config";

import { vendorLabel } from "./config";
import { manualPnl, shipmentPnl, type PnlRow } from "./pnl";

const num = (v: { toNumber(): number } | null | undefined): number | null =>
  v == null ? null : v.toNumber();

/** Statuses a sale can be in once money has moved. */
const BOOKED_STATUSES: ShipmentStatus[] = [
  ShipmentStatus.BOOKED,
  ShipmentStatus.PROCESSING,
  ShipmentStatus.DOCUMENTS_PENDING,
  ShipmentStatus.IN_TRANSIT,
  ShipmentStatus.CUSTOMS_HOLD,
  ShipmentStatus.OUT_FOR_DELIVERY,
  ShipmentStatus.DELIVERED,
  ShipmentStatus.ON_HOLD,
  ShipmentStatus.CANCELLED,
];

function laneName(from: string | null | undefined, to: string | null | undefined): string {
  return `${from?.trim() || "India"} to ${to?.trim() || "India"}`;
}

export async function loadShipmentPnl(from: Date, to: Date): Promise<PnlRow[]> {
  const rows = await prisma.shipment.findMany({
    where: { bookedAt: { gte: from, lt: to }, status: { in: BOOKED_STATUSES } },
    select: {
      id: true,
      shipmentNumber: true,
      bookedAt: true,
      mode: true,
      status: true,
      orgId: true,
      org: { select: { name: true, isBusinessAssociate: true } },
      selectedVendorId: true,
      selectedVendorName: true,
      firstMileVendorId: true,
      pickupIncluded: true,
      quotedTotal: true,
      firstMileCharge: true,
      netPayable: true,
      markupPercentApplied: true,
      estimatedVendorCost: true,
      estimatedFirstMileCost: true,
      intlAwbNumber: true,
      domesticAwbNumber: true,
      hawbNumber: true,
      deliveryAddress: { select: { country: true, state: true } },
      pickupAddress: { select: { state: true } },
      taxInvoices: {
        where: { docType: TaxDocType.TAX_INVOICE },
        select: { taxableValue: true, totalTax: true },
      },
      // Lines on posted vendor bills, either leg. Ignored lines are not ours.
      vendorBillLines: {
        where: {
          bill: { status: VendorBillStatus.POSTED },
          status: { not: VendorBillLineStatus.IGNORED },
        },
        select: { leg: true, taxable: true, status: true, bill: { select: { type: true } } },
      },
    },
    orderBy: { bookedAt: "desc" },
  });

  return rows.map((s) => {
    const isDomestic = s.mode === ShipmentMode.DOMESTIC;
    const invoice = s.taxInvoices[0];
    const country = s.deliveryAddress?.country?.trim() || "Unknown";
    const firstMileCharge = s.pickupIncluded ? (num(s.firstMileCharge) ?? 0) : 0;
    const billed = { MAIN: null as number | null, FIRST_MILE: null as number | null };
    let hasDispute = false;
    for (const l of s.vendorBillLines) {
      if (l.leg !== VendorBillLeg.MAIN && l.leg !== VendorBillLeg.FIRST_MILE) continue;
      const sign = l.bill.type === VendorBillType.CREDIT_NOTE ? -1 : 1;
      billed[l.leg] = (billed[l.leg] ?? 0) + sign * l.taxable.toNumber();
      if (l.status === VendorBillLineStatus.DISPUTE) hasDispute = true;
    }
    return shipmentPnl({
      billedMain: billed.MAIN == null ? null : Math.round(billed.MAIN * 100) / 100,
      billedFirstMile: billed.FIRST_MILE == null ? null : Math.round(billed.FIRST_MILE * 100) / 100,
      hasDispute,
      id: s.id,
      shipmentNumber: s.shipmentNumber,
      awb: s.intlAwbNumber ?? s.domesticAwbNumber ?? s.hawbNumber ?? null,
      bookedAt: s.bookedAt!,
      mode: s.mode,
      cancelled: s.status === ShipmentStatus.CANCELLED,
      customerKey: `org:${s.orgId}`,
      customerName: s.org.name,
      customerKind: s.org.isBusinessAssociate ? "BA" : "STANDARD",
      vendorKey: s.selectedVendorId?.toLowerCase() || "unknown",
      vendorName: vendorLabel(s.selectedVendorId, s.selectedVendorName),
      firstMileVendorKey: firstMileCharge > 0 ? s.firstMileVendorId?.toLowerCase() || "unknown" : null,
      firstMileVendorName: firstMileCharge > 0 ? vendorLabel(s.firstMileVendorId) : null,
      destinationKey: isDomestic
        ? `lane:${(s.pickupAddress?.state ?? "").toLowerCase()}>${(s.deliveryAddress?.state ?? "").toLowerCase()}`
        : `country:${country.toLowerCase()}`,
      destinationName: isDomestic
        ? laneName(s.pickupAddress?.state, s.deliveryAddress?.state)
        : country,
      gstRatePercent: taxTreatmentFor(s.mode).ratePercent,
      quotedTotal: num(s.quotedTotal) ?? 0,
      firstMileCharge,
      netPayable: num(s.netPayable),
      markupPercent: num(s.markupPercentApplied),
      estimatedVendorCost: num(s.estimatedVendorCost),
      estimatedFirstMileCost: num(s.estimatedFirstMileCost),
      invoiceTaxable: invoice ? invoice.taxableValue.toNumber() : null,
      invoiceTax: invoice ? invoice.totalTax.toNumber() : null,
    });
  });
}

export async function loadManualPnl(from: Date, to: Date): Promise<PnlRow[]> {
  const rows = await prisma.manualInvoice.findMany({
    where: {
      issueDate: { gte: from, lt: to },
      status: { in: [ManualInvoiceStatus.ISSUED, ManualInvoiceStatus.PAID] },
      deletedAt: null,
      invoiceNumber: { not: null },
    },
    select: {
      id: true,
      invoiceNumber: true,
      issueDate: true,
      mode: true,
      docType: true,
      taxableValue: true,
      totalTax: true,
      orgId: true,
      org: { select: { name: true, isBusinessAssociate: true } },
      billingParty: {
        select: {
          id: true,
          legalName: true,
          orgId: true,
          org: { select: { name: true, isBusinessAssociate: true } },
        },
      },
      importBatch: { select: { profile: { select: { name: true } } } },
    },
    orderBy: { issueDate: "desc" },
  });

  // The vendor cost a bulk import saved, keyed by the invoice it raised.
  const costs = await prisma.invoiceImportShipment.findMany({
    where: { invoiceId: { in: rows.map((r) => r.id) } },
    select: { invoiceId: true, costTotal: true },
  });
  const costBy = new Map(costs.map((c) => [c.invoiceId, c.costTotal.toNumber()]));

  return rows.map((m) => {
    const orgId = m.orgId ?? m.billingParty.orgId;
    const org = m.org ?? m.billingParty.org;
    return manualPnl({
      id: m.id,
      invoiceNumber: m.invoiceNumber!,
      issuedAt: m.issueDate,
      mode: m.mode,
      creditNote: m.docType === ManualInvoiceDocType.CREDIT_NOTE,
      customerKey: orgId ? `org:${orgId}` : `party:${m.billingParty.id}`,
      customerName: org?.name ?? m.billingParty.legalName,
      customerKind: org ? (org.isBusinessAssociate ? "BA" : "STANDARD") : "BILLING_ONLY",
      taxableValue: m.taxableValue.toNumber(),
      totalTax: m.totalTax.toNumber(),
      importCost: costBy.get(m.id) ?? null,
      importVendorName: m.importBatch?.profile.name ?? null,
    });
  });
}

/** Every sale in [from, to), newest first. */
export async function loadPnlRows(from: Date, to: Date): Promise<PnlRow[]> {
  const [shipments, manual] = await Promise.all([loadShipmentPnl(from, to), loadManualPnl(from, to)]);
  return [...shipments, ...manual].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}
