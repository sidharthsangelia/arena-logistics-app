"use server";

/**
 * Ledger writes for vendors: the vendor's own details, payments to credit
 * vendors, prepaid wallet money and portal balance checks (docs/adminLedger.md
 * section 7). Every action checks the ledger lock and writes an audit entry in
 * the same transaction. No types are exported from this file.
 */

import * as Sentry from "@sentry/nextjs";
import { z } from "zod";

import { prisma } from "@/utils/db";
import {
  VendorBillReader,
  VendorPaymentMethod,
  VendorPaymentMode,
  VendorWalletTxnType,
} from "@/generated/prisma";
import { audit } from "@/lib/ledger/audit.server";
import { LedgerInputError, ledgerActor, ledgerErrorMessage } from "@/lib/ledger/actor.server";
import { currentWalletBalance } from "@/lib/ledger/vendors.server";
import { istDayStart } from "@/lib/ledger/dates";

type Result = { ok: boolean; message: string };

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date");
const money = z.coerce.number().finite();

async function run(name: string, fn: () => Promise<string>, fallback: string): Promise<Result> {
  return Sentry.withScope(async (scope) => {
    scope.setTag("action", name);
    try {
      return { ok: true, message: await fn() };
    } catch (error) {
      const { message, expected } = ledgerErrorMessage(error, fallback);
      if (!expected) {
        console.error(`[${name}]`, error);
        Sentry.captureException(error);
      }
      return { ok: false, message };
    }
  });
}

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (!r.success) throw new LedgerInputError(r.error.issues[0]?.message ?? "Check the form.");
  return r.data;
}

// ── Vendor details ────────────────────────────────────────────────────────

const vendorSchema = z.object({
  legalName: z.string().trim().min(2, "Give the vendor's name").max(160),
  tradeName: z.string().trim().max(160).optional().default(""),
  gstin: z.string().trim().toUpperCase().max(15).optional().default(""),
  pan: z.string().trim().toUpperCase().max(10).optional().default(""),
  stateCode: z.string().trim().max(2).optional().default(""),
  paymentMode: z.enum(["PREPAID", "CREDIT"]),
  paymentTermsDays: z.coerce.number().int().min(0).max(365),
  tdsPercent: z.coerce.number().min(0).max(20),
  reader: z.enum(["AI", "SHEET", "MANUAL"]),
  lowBalanceThreshold: z.string().trim().optional().default(""),
  walletSince: z.string().trim().optional().default(""),
  notes: z.string().trim().max(2000).optional().default(""),
  active: z.boolean(),
});

export async function updateVendorAction(vendorId: string, input: unknown): Promise<Result> {
  return run(
    "updateVendor",
    async () => {
      const actor = await ledgerActor();
      const v = parse(vendorSchema, input);
      const threshold = v.lowBalanceThreshold ? Number(v.lowBalanceThreshold) : null;
      if (threshold != null && !Number.isFinite(threshold)) throw new LedgerInputError("The low balance figure is not a number.");
      const since = v.walletSince ? istDayStart(parse(day, v.walletSince)) : null;
      await prisma.$transaction(async (tx) => {
        const before = await tx.vendor.findUniqueOrThrow({ where: { id: vendorId } });
        const after = await tx.vendor.update({
          where: { id: vendorId },
          data: {
            legalName: v.legalName,
            tradeName: v.tradeName || null,
            gstin: v.gstin || null,
            pan: v.pan || null,
            stateCode: v.stateCode || null,
            paymentMode: v.paymentMode as VendorPaymentMode,
            paymentTermsDays: v.paymentTermsDays,
            tdsPercent: v.tdsPercent,
            reader: v.reader as VendorBillReader,
            lowBalanceThreshold: threshold,
            walletSince: since,
            notes: v.notes || null,
            active: v.active,
          },
        });
        await audit(tx, { entity: "Vendor", entityId: vendorId, action: "update", before, after, ...actor });
      });
      return "Saved.";
    },
    "Could not save the vendor. Try again.",
  );
}

// ── Payments to credit vendors ────────────────────────────────────────────

const paymentSchema = z.object({
  amount: money.positive("Enter what was paid"),
  tdsWithheld: money.min(0).default(0),
  paidAt: day,
  method: z.enum(["BANK_TRANSFER", "UPI", "CHEQUE", "CASH", "CARD", "OTHER"]),
  reference: z.string().trim().max(120).optional().default(""),
  note: z.string().trim().max(500).optional().default(""),
});

export async function recordVendorPaymentAction(vendorId: string, input: unknown): Promise<Result> {
  return run(
    "recordVendorPayment",
    async () => {
      const actor = await ledgerActor();
      const p = parse(paymentSchema, input);
      await prisma.$transaction(async (tx) => {
        const row = await tx.vendorPayment.create({
          data: {
            vendorId,
            amount: p.amount,
            tdsWithheld: p.tdsWithheld,
            paidAt: istDayStart(p.paidAt),
            method: p.method as VendorPaymentMethod,
            reference: p.reference || null,
            note: p.note || null,
            createdById: actor.userId,
            createdByName: actor.userName,
          },
        });
        await audit(tx, { entity: "VendorPayment", entityId: row.id, action: "create", after: row, ...actor });
      });
      return "Payment recorded. It settles the oldest bills first.";
    },
    "Could not record the payment. Try again.",
  );
}

export async function reverseVendorPaymentAction(paymentId: string, reason: string): Promise<Result> {
  return run(
    "reverseVendorPayment",
    async () => {
      const actor = await ledgerActor();
      const why = reason.trim();
      if (why.length < 3) throw new LedgerInputError("Say why the payment is being reversed.");
      await prisma.$transaction(async (tx) => {
        const row = await tx.vendorPayment.findUniqueOrThrow({ where: { id: paymentId } });
        if (row.reversedAt) throw new LedgerInputError("That payment is already reversed.");
        await tx.vendorPayment.update({
          where: { id: paymentId },
          data: { reversedAt: new Date(), reversedByName: actor.userName, reversalReason: why },
        });
        await audit(tx, { entity: "VendorPayment", entityId: paymentId, action: "reverse", before: row, after: { reason: why }, ...actor });
      });
      return "Payment reversed.";
    },
    "Could not reverse the payment. Try again.",
  );
}

// ── Prepaid wallets ───────────────────────────────────────────────────────

const walletSchema = z.object({
  type: z.enum(["OPENING", "RECHARGE", "REFUND", "ADJUSTMENT"]),
  amount: money.refine((n) => n !== 0, "Enter an amount"),
  date: day,
  method: z.enum(["BANK_TRANSFER", "UPI", "CHEQUE", "CASH", "CARD", "OTHER"]).optional(),
  reference: z.string().trim().max(120).optional().default(""),
  note: z.string().trim().max(500).optional().default(""),
});

export async function addWalletTxnAction(vendorId: string, input: unknown): Promise<Result> {
  return run(
    "addVendorWalletTxn",
    async () => {
      const actor = await ledgerActor();
      const t = parse(walletSchema, input);
      if (t.type !== "ADJUSTMENT" && t.amount < 0) throw new LedgerInputError("Only an adjustment can be negative.");
      if (t.type === "ADJUSTMENT" && !t.note) throw new LedgerInputError("Say what the adjustment corrects.");
      const date = istDayStart(t.date);
      await prisma.$transaction(async (tx) => {
        if (t.type === "OPENING") {
          const existing = await tx.vendorWalletTxn.findFirst({
            where: { vendorId, type: VendorWalletTxnType.OPENING, reversedAt: null },
          });
          if (existing) throw new LedgerInputError("This wallet already has an opening balance. Reverse it first.");
          // The wallet is worked out from the opening date onwards.
          await tx.vendor.update({ where: { id: vendorId }, data: { walletSince: date } });
        }
        const row = await tx.vendorWalletTxn.create({
          data: {
            vendorId,
            type: t.type as VendorWalletTxnType,
            amount: t.amount,
            date,
            method: (t.method as VendorPaymentMethod | undefined) ?? null,
            reference: t.reference || null,
            note: t.note || null,
            createdById: actor.userId,
            createdByName: actor.userName,
          },
        });
        await audit(tx, { entity: "VendorWalletTxn", entityId: row.id, action: "create", after: row, ...actor });
      });
      return t.type === "OPENING" ? "Opening balance set. The wallet counts from this date." : "Saved.";
    },
    "Could not save that. Try again.",
  );
}

export async function reverseWalletTxnAction(txnId: string, reason: string): Promise<Result> {
  return run(
    "reverseVendorWalletTxn",
    async () => {
      const actor = await ledgerActor();
      const why = reason.trim();
      if (why.length < 3) throw new LedgerInputError("Say why it is being reversed.");
      await prisma.$transaction(async (tx) => {
        const row = await tx.vendorWalletTxn.findUniqueOrThrow({ where: { id: txnId } });
        if (row.reversedAt) throw new LedgerInputError("Already reversed.");
        await tx.vendorWalletTxn.update({
          where: { id: txnId },
          data: { reversedAt: new Date(), reversedByName: actor.userName, reversalReason: why },
        });
        await audit(tx, { entity: "VendorWalletTxn", entityId: txnId, action: "reverse", before: row, after: { reason: why }, ...actor });
      });
      return "Reversed.";
    },
    "Could not reverse it. Try again.",
  );
}

export async function addBalanceCheckAction(vendorId: string, portalBalance: number): Promise<Result> {
  return run(
    "addVendorBalanceCheck",
    async () => {
      const actor = await ledgerActor();
      const portal = parse(money, portalBalance);
      const app = await currentWalletBalance(vendorId);
      await prisma.$transaction(async (tx) => {
        const row = await tx.vendorBalanceCheck.create({
          data: { vendorId, portalBalance: portal, appBalance: app, createdByName: actor.userName },
        });
        await audit(tx, { entity: "VendorBalanceCheck", entityId: row.id, action: "create", after: row, ...actor });
      });
      const gap = Math.round((portal - app) * 100) / 100;
      return gap === 0 ? "Matches the ledger." : `Saved. The portal is ₹${Math.abs(gap).toLocaleString("en-IN")} ${gap > 0 ? "above" : "below"} the ledger.`;
    },
    "Could not save the balance. Try again.",
  );
}

export async function acknowledgeBalanceCheckAction(checkId: string, note: string): Promise<Result> {
  return run(
    "acknowledgeVendorBalanceCheck",
    async () => {
      const actor = await ledgerActor();
      const why = note.trim();
      if (why.length < 3) throw new LedgerInputError("Say what explains the gap.");
      await prisma.$transaction(async (tx) => {
        await tx.vendorBalanceCheck.update({
          where: { id: checkId },
          data: { acknowledgedAt: new Date(), acknowledgedNote: why },
        });
        await audit(tx, { entity: "VendorBalanceCheck", entityId: checkId, action: "acknowledge", after: { note: why }, ...actor });
      });
      return "Cleared from the Inbox.";
    },
    "Could not save that. Try again.",
  );
}
