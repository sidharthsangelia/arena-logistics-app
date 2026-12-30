/**
 * lib/ledger/vendorBills/bills.server.ts
 *
 * What happens to a vendor bill after the boss types its header (docs/
 * adminLedger.md section 6): lines are read, every AWB is matched to a
 * shipment and leg, each line is judged against the cost we expected, the bill
 * is checked against its typed totals, and it posts itself when every check
 * passes. Anything that does not pass waits in the Inbox.
 *
 * Callers do requireLedgerAccess(). Every write goes through audit().
 */

import "server-only";

import { prisma } from "@/utils/db";
import {
  Prisma,
  ShipmentStatus,
  VendorBillLeg,
  VendorBillLineResolution,
  VendorBillLineStatus,
  VendorBillStatus,
  VendorBillType,
} from "@/generated/prisma";
import { taxTreatmentFor } from "@/lib/invoices/tax/config";

import { audit } from "../audit.server";
import { estimateVendorCostExGst } from "../money";
import {
  checksPass,
  judgeLine,
  mergeSameAwb,
  normaliseAwb,
  runBillChecks,
  type BillCheck,
  type LineStatus,
  type ReadLine,
} from "./rules";

type Tx = Prisma.TransactionClient;
type Actor = { userId: string | null; userName: string | null };

const num = (d: Prisma.Decimal | null | undefined) => (d == null ? null : d.toNumber());

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

interface Target {
  shipmentId: string | null;
  importShipmentId: string | null;
  leg: VendorBillLeg;
  expected: number | null;
}

/**
 * Every AWB on the bill to the shipment and leg it belongs to. `alt` maps an
 * AWB to the other keys its sheet row carried (the bulk import's key column).
 */
async function findTargets(tx: Tx, awbs: string[], alt: Map<string, string[]> = new Map()): Promise<Map<string, Target>> {
  const keys = [...new Set(awbs)];
  const out = new Map<string, Target>();
  if (keys.length === 0) return out;

  const shipments = await tx.shipment.findMany({
    where: {
      OR: [
        { intlAwbNumber: { in: keys } },
        { domesticAwbNumber: { in: keys } },
        { hawbNumber: { in: keys } },
        { mawbNumber: { in: keys } },
        { firstMileTrackingNumber: { in: keys } },
      ],
      status: { notIn: [ShipmentStatus.DRAFT, ShipmentStatus.PENDING_PAYMENT] },
    },
    select: {
      id: true,
      mode: true,
      intlAwbNumber: true,
      domesticAwbNumber: true,
      hawbNumber: true,
      mawbNumber: true,
      firstMileTrackingNumber: true,
      quotedTotal: true,
      firstMileCharge: true,
      markupPercentApplied: true,
      estimatedVendorCost: true,
      estimatedFirstMileCost: true,
    },
  });

  for (const s of shipments) {
    const rate = taxTreatmentFor(s.mode).ratePercent;
    const markup = num(s.markupPercentApplied);
    const main =
      num(s.estimatedVendorCost) ?? estimateVendorCostExGst(num(s.quotedTotal) ?? 0, markup, rate);
    const fm =
      num(s.estimatedFirstMileCost) ??
      (s.firstMileCharge ? estimateVendorCostExGst(num(s.firstMileCharge) ?? 0, markup, rate) : null);
    for (const a of [s.intlAwbNumber, s.domesticAwbNumber, s.hawbNumber, s.mawbNumber]) {
      if (a) out.set(normaliseAwb(a), { shipmentId: s.id, importShipmentId: null, leg: VendorBillLeg.MAIN, expected: main });
    }
    if (s.firstMileTrackingNumber) {
      out.set(normaliseAwb(s.firstMileTrackingNumber), {
        shipmentId: s.id,
        importShipmentId: null,
        leg: VendorBillLeg.FIRST_MILE,
        expected: fm,
      });
    }
  }

  // Shipments Arena billed through a bulk import (off-platform), keyed by the
  // vendor's own waybill. Their cost is the one the import saved.
  const missing = keys.filter((k) => !out.has(k));
  if (missing.length) {
    const lookFor = new Map<string, string>(); // import key -> AWB
    for (const k of missing) {
      lookFor.set(k, k);
      for (const a of alt.get(k) ?? []) lookFor.set(a, k);
    }
    const imports = await tx.invoiceImportShipment.findMany({
      where: { shipmentKey: { in: [...lookFor.keys()] } },
      select: { id: true, shipmentKey: true, costTotal: true },
    });
    for (const i of imports) {
      const awb = lookFor.get(i.shipmentKey) ?? normaliseAwb(i.shipmentKey);
      if (out.has(awb)) continue;
      out.set(awb, {
        shipmentId: null,
        importShipmentId: i.id,
        leg: VendorBillLeg.OFF_PLATFORM,
        expected: i.costTotal.toNumber(),
      });
    }
  }
  return out;
}

/** AWBs this vendor already billed on another live invoice. */
async function billedBefore(tx: Tx, vendorId: string, billId: string, awbs: string[]): Promise<Set<string>> {
  if (awbs.length === 0) return new Set();
  const rows = await tx.vendorBillLine.findMany({
    where: {
      awb: { in: [...new Set(awbs)] },
      billId: { not: billId },
      status: { not: VendorBillLineStatus.IGNORED },
      bill: { vendorId, type: VendorBillType.INVOICE, status: { not: VendorBillStatus.VOID } },
    },
    select: { awb: true },
  });
  return new Set(rows.map((r) => r.awb));
}

// ---------------------------------------------------------------------------
// Checks and status
// ---------------------------------------------------------------------------

/** Re-run the checks and move the bill on if it now passes. */
async function refreshBill(tx: Tx, billId: string, actor: Actor, autoPost: boolean): Promise<BillCheck[]> {
  const bill = await tx.vendorBill.findUniqueOrThrow({
    where: { id: billId },
    select: {
      id: true,
      status: true,
      taxableTotal: true,
      gstTotal: true,
      billTotal: true,
      lines: { select: { taxable: true, gst: true, total: true, status: true } },
    },
  });
  const checks = runBillChecks(
    {
      taxableTotal: bill.taxableTotal.toNumber(),
      gstTotal: bill.gstTotal.toNumber(),
      billTotal: bill.billTotal.toNumber(),
    },
    bill.lines.map((l) => ({
      taxable: l.taxable.toNumber(),
      gst: l.gst.toNumber(),
      total: l.total.toNumber(),
      status: l.status as LineStatus,
    })),
  );
  const pass = checksPass(checks);
  const post = autoPost && pass && bill.status !== VendorBillStatus.POSTED && bill.status !== VendorBillStatus.VOID;
  await tx.vendorBill.update({
    where: { id: billId },
    data: {
      checks: checks as unknown as Prisma.InputJsonValue,
      ...(post
        ? { status: VendorBillStatus.POSTED, postedAt: new Date(), postedByName: actor.userName ?? "Automatic" }
        : bill.status === VendorBillStatus.READING
          ? { status: VendorBillStatus.NEEDS_REVIEW }
          : {}),
    },
  });
  if (post) await audit(tx, { entity: "VendorBill", entityId: billId, action: "post", after: { automatic: true }, ...actor });
  return checks;
}

// ---------------------------------------------------------------------------
// Writing lines
// ---------------------------------------------------------------------------

/** Replace a bill's lines with freshly read ones, matched and judged. */
export async function applyReadLines(
  billId: string,
  read: readonly ReadLine[],
  actor: Actor,
  extra: { readerRaw?: unknown; readError?: string | null } = {},
): Promise<{ checks: BillCheck[]; lines: number }> {
  return prisma.$transaction(
    async (tx) => {
      const bill = await tx.vendorBill.findUniqueOrThrow({
        where: { id: billId },
        select: { id: true, vendorId: true, type: true, status: true },
      });
      if (bill.status === VendorBillStatus.POSTED || bill.status === VendorBillStatus.VOID) {
        throw new Error("A posted or void bill's lines cannot be replaced. Void it and upload again.");
      }

      const lines = mergeSameAwb(read);
      const alt = new Map(lines.filter((l) => l.altKeys?.length).map((l) => [l.awb, l.altKeys!]));
      const targets = await findTargets(tx, lines.map((l) => l.awb), alt);
      const dupes = bill.type === VendorBillType.INVOICE ? await billedBefore(tx, bill.vendorId, billId, lines.map((l) => l.awb)) : new Set<string>();

      await tx.vendorBillLine.deleteMany({ where: { billId } });
      await tx.vendorBillLine.createMany({
        data: lines.map((l, i) => {
          const t = targets.get(l.awb);
          const judged = judgeLine({
            found: Boolean(t),
            duplicate: dupes.has(l.awb),
            billType: bill.type,
            taxable: l.taxable,
            expected: t?.expected ?? null,
          });
          return {
            billId,
            lineNo: l.lineNo ?? i + 1,
            awb: l.awb,
            shipmentId: t?.shipmentId ?? null,
            importShipmentId: t?.importShipmentId ?? null,
            leg: t?.leg ?? VendorBillLeg.NONE,
            taxable: l.taxable,
            gst: l.gst,
            total: l.total,
            expectedCost: t?.expected ?? null,
            variance: judged.variance,
            status: judged.status as VendorBillLineStatus,
            raw: (l.raw ?? (l.altKeys ? { altKeys: l.altKeys } : undefined)) as Prisma.InputJsonValue | undefined,
          };
        }),
      });

      await tx.vendorBill.update({
        where: { id: billId },
        data: {
          status: VendorBillStatus.NEEDS_REVIEW,
          readError: extra.readError ?? null,
          ...(extra.readerRaw !== undefined ? { readerRaw: extra.readerRaw as Prisma.InputJsonValue } : {}),
        },
      });
      await audit(tx, { entity: "VendorBill", entityId: billId, action: "read-lines", after: { lines: lines.length }, ...actor });
      const checks = await refreshBill(tx, billId, actor, true);
      return { checks, lines: lines.length };
    },
    { timeout: 60_000 },
  );
}

export async function markReadFailed(billId: string, message: string): Promise<void> {
  await prisma.vendorBill.update({
    where: { id: billId },
    data: { status: VendorBillStatus.NEEDS_REVIEW, readError: message },
  });
}

// ---------------------------------------------------------------------------
// Decisions on one line
// ---------------------------------------------------------------------------

export type LineDecision =
  | { kind: "accept" }
  | { kind: "raised"; note: string }
  | { kind: "ignore"; note: string }
  | { kind: "match"; reference: string };

export class LineDecisionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LineDecisionError";
  }
}

export async function decideLine(lineId: string, d: LineDecision, actor: Actor): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const line = await tx.vendorBillLine.findUniqueOrThrow({
      where: { id: lineId },
      include: { bill: { select: { id: true, type: true, status: true, vendor: { select: { key: true } } } } },
    });
    if (line.bill.status === VendorBillStatus.VOID) throw new LineDecisionError("This bill is void.");
    const before = { status: line.status, shipmentId: line.shipmentId, resolution: line.resolution, note: line.note };
    const stamp = { resolvedAt: new Date(), resolvedByName: actor.userName };

    if (d.kind === "accept") {
      await tx.vendorBillLine.update({
        where: { id: lineId },
        data: { status: VendorBillLineStatus.RESOLVED, resolution: VendorBillLineResolution.ACCEPT_BILLED, ...stamp },
      });
    } else if (d.kind === "raised") {
      await tx.vendorBillLine.update({
        where: { id: lineId },
        data: {
          status: VendorBillLineStatus.RESOLVED,
          resolution: VendorBillLineResolution.DISPUTED_WITH_VENDOR,
          note: d.note,
          ...stamp,
        },
      });
    } else if (d.kind === "ignore") {
      await tx.vendorBillLine.update({
        where: { id: lineId },
        data: { status: VendorBillLineStatus.IGNORED, note: d.note, ...stamp },
      });
    } else {
      const ref = d.reference.trim();
      const byArn = await tx.shipment.findUnique({ where: { shipmentNumber: ref }, select: { id: true } });
      const targets = byArn ? null : await findTargets(tx, [normaliseAwb(ref)]);
      let target: Target | undefined = targets?.get(normaliseAwb(ref));
      if (byArn) {
        // Matched by ARN: the leg is whichever this vendor carries.
        const t = await findTargetsForShipment(tx, byArn.id, line.bill.vendor.key);
        target = t;
      }
      if (!target) throw new LineDecisionError(`No shipment found for ${ref}. Use the ARN or a waybill number.`);
      const judged = judgeLine({
        found: true,
        duplicate: false,
        billType: line.bill.type,
        taxable: line.taxable.toNumber(),
        expected: target.expected,
      });
      await tx.vendorBillLine.update({
        where: { id: lineId },
        data: {
          shipmentId: target.shipmentId,
          importShipmentId: target.importShipmentId,
          leg: target.leg,
          expectedCost: target.expected,
          variance: judged.variance,
          status: judged.status as VendorBillLineStatus,
          resolution: VendorBillLineResolution.MATCHED_BY_HAND,
          ...stamp,
        },
      });
    }

    await audit(tx, { entity: "VendorBillLine", entityId: lineId, action: `decide:${d.kind}`, before, after: d, ...actor });
    await refreshBill(tx, line.bill.id, actor, true);
  });
}

/**
 * A shipment matched by ARN: the leg is the one this vendor carries. A pickup
 * courier that is not also the main vendor billed the first mile.
 */
async function findTargetsForShipment(tx: Tx, shipmentId: string, vendorKey: string): Promise<Target | undefined> {
  const s = await tx.shipment.findUnique({
    where: { id: shipmentId },
    select: {
      id: true,
      mode: true,
      quotedTotal: true,
      firstMileCharge: true,
      markupPercentApplied: true,
      estimatedVendorCost: true,
      estimatedFirstMileCost: true,
      selectedVendorId: true,
      firstMileVendorId: true,
    },
  });
  if (!s) return undefined;
  const rate = taxTreatmentFor(s.mode).ratePercent;
  const markup = num(s.markupPercentApplied);
  const firstMile =
    s.firstMileVendorId?.toLowerCase() === vendorKey && s.selectedVendorId?.toLowerCase() !== vendorKey;
  if (firstMile) {
    const expected =
      num(s.estimatedFirstMileCost) ?? estimateVendorCostExGst(num(s.firstMileCharge) ?? 0, markup, rate);
    return { shipmentId: s.id, importShipmentId: null, leg: VendorBillLeg.FIRST_MILE, expected };
  }
  const expected = num(s.estimatedVendorCost) ?? estimateVendorCostExGst(num(s.quotedTotal) ?? 0, markup, rate);
  return { shipmentId: s.id, importShipmentId: null, leg: VendorBillLeg.MAIN, expected };
}

// ---------------------------------------------------------------------------
// Bill decisions
// ---------------------------------------------------------------------------

export async function postBill(billId: string, reason: string | null, actor: Actor): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const bill = await tx.vendorBill.findUniqueOrThrow({ where: { id: billId }, select: { status: true } });
    if (bill.status === VendorBillStatus.VOID) throw new LineDecisionError("This bill is void.");
    if (bill.status === VendorBillStatus.POSTED) return;
    const checks = await refreshBill(tx, billId, actor, false);
    if (!checksPass(checks) && !reason?.trim()) {
      throw new LineDecisionError("Some checks fail. Give a reason to post it anyway.");
    }
    await tx.vendorBill.update({
      where: { id: billId },
      data: { status: VendorBillStatus.POSTED, postedAt: new Date(), postedByName: actor.userName },
    });
    await audit(tx, { entity: "VendorBill", entityId: billId, action: "post", after: { reason }, ...actor });
  });
}

export async function voidBill(billId: string, reason: string, actor: Actor): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const bill = await tx.vendorBill.findUniqueOrThrow({ where: { id: billId }, select: { status: true, billNumber: true } });
    if (bill.status === VendorBillStatus.VOID) return;
    // The number is freed for the corrected upload; the void copy keeps it
    // with a suffix, so nothing is deleted.
    await tx.vendorBill.update({
      where: { id: billId },
      data: {
        status: VendorBillStatus.VOID,
        voidedAt: new Date(),
        voidReason: reason,
        billNumber: `${bill.billNumber} (void ${billId.slice(-6)})`,
      },
    });
    await audit(tx, { entity: "VendorBill", entityId: billId, action: "void", before: { status: bill.status }, after: { reason }, ...actor });
  });
}

/** Header fields can be corrected until the bill posts. */
export async function updateBillHeader(
  billId: string,
  patch: { taxableTotal: number; gstTotal: number; billTotal: number; billNumber: string; billDate: Date; dueDate: Date | null },
  actor: Actor,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const bill = await tx.vendorBill.findUniqueOrThrow({ where: { id: billId } });
    if (bill.status === VendorBillStatus.POSTED || bill.status === VendorBillStatus.VOID) {
      throw new LineDecisionError("A posted or void bill cannot be edited. Void it and upload again.");
    }
    await tx.vendorBill.update({ where: { id: billId }, data: patch });
    await audit(tx, {
      entity: "VendorBill",
      entityId: billId,
      action: "update-header",
      before: {
        taxableTotal: bill.taxableTotal,
        gstTotal: bill.gstTotal,
        billTotal: bill.billTotal,
        billNumber: bill.billNumber,
        billDate: bill.billDate,
        dueDate: bill.dueDate,
      },
      after: patch,
      ...actor,
    });
    await refreshBill(tx, billId, actor, true);
  });
}
