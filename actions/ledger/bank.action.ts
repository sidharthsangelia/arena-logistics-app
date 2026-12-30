"use server";

/**
 * Ledger writes for bank and cash (docs/adminLedger.md section 8): accounts,
 * a decision on one statement line, learned rules, and asking for a Razorpay
 * pull. Every action checks the ledger lock and is audited. No types are
 * exported from this file.
 */

import * as Sentry from "@sentry/nextjs";
import { z } from "zod";

import { prisma } from "@/utils/db";
import { BankAccountKind } from "@/generated/prisma";
import { inngest, razorpaySyncRequested } from "@/lib/inngest/client";
import { LedgerInputError, ledgerActor, ledgerErrorMessage } from "@/lib/ledger/actor.server";
import { audit } from "@/lib/ledger/audit.server";
import { autoMatchAccount, decideBankLine, type LineDecision } from "@/lib/ledger/bank/bank.server";
import { razorpayConfigured } from "@/lib/ledger/bank/razorpay.server";
import { LEDGER_HISTORY_START, istDayKey, istDayStart } from "@/lib/ledger/dates";

type Result = { ok: boolean; message: string };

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

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date");

const accountSchema = z.object({
  kind: z.enum(["BANK", "CASH"]),
  name: z.string().trim().min(2, "Name the account").max(80),
  bankName: z.string().trim().max(80).optional().default(""),
  last4: z.string().trim().regex(/^\d{0,4}$/, "Last 4 digits only").optional().default(""),
  openingBalance: z.coerce.number().finite(),
  openingDate: day,
});

export async function saveBankAccountAction(accountId: string | null, input: unknown): Promise<Result> {
  return run(
    "saveBankAccount",
    async () => {
      const actor = await ledgerActor();
      const a = parse(accountSchema, input);
      const data = {
        kind: a.kind as BankAccountKind,
        name: a.name,
        bankName: a.bankName || null,
        last4: a.last4 || null,
        openingBalance: a.openingBalance,
        openingDate: istDayStart(a.openingDate),
      };
      await prisma.$transaction(async (tx) => {
        if (accountId) {
          const before = await tx.bankAccount.findUniqueOrThrow({ where: { id: accountId } });
          const after = await tx.bankAccount.update({ where: { id: accountId }, data });
          await audit(tx, { entity: "BankAccount", entityId: accountId, action: "update", before, after, ...actor });
        } else {
          const row = await tx.bankAccount.create({ data });
          await audit(tx, { entity: "BankAccount", entityId: row.id, action: "create", after: row, ...actor });
        }
      });
      return accountId ? "Saved." : "Account added.";
    },
    "Could not save the account. Try again.",
  );
}

const decisionSchema = z.union([
  z.object({ reset: z.literal(true) }),
  z.object({ ignore: z.literal(true), note: z.string().trim().min(3, "Say why it is not ledger money").max(300) }),
  z.object({ create: z.enum(["VENDOR_PAYMENT", "VENDOR_RECHARGE"]), vendorId: z.string().min(1, "Pick the vendor") }),
  z.object({
    kind: z.enum([
      "RAZORPAY_SETTLEMENT",
      "CUSTOMER_WALLET_PAYMENT",
      "PAYMENT_COLLECTION",
      "MANUAL_INVOICE_PAYMENT",
      "UPLOADED_INVOICE_PAYMENT",
      "VENDOR_PAYMENT",
      "VENDOR_RECHARGE",
    ]),
    matchId: z.string().min(1),
  }),
  z.object({
    kind: z.enum(["CASH_DEPOSIT", "BANK_CHARGES", "TRANSFER", "OTHER", "COD_REMITTANCE", "COD_PAYOUT"]),
    partyId: z.string().nullable().optional(),
    note: z.string().trim().max(300).nullable().optional(),
  }),
]);

const rememberSchema = z
  .object({ contains: z.string().trim().min(3, "The rule needs at least 3 letters to look for").max(60), allAccounts: z.boolean() })
  .nullable();

export async function decideBankLineAction(lineId: string, decision: unknown, remember: unknown): Promise<Result> {
  return run(
    "decideBankLine",
    async () => {
      const actor = await ledgerActor();
      const d = parse(decisionSchema, decision) as LineDecision;
      const r = parse(rememberSchema, remember ?? null);
      await decideBankLine(lineId, d, r, actor);
      return r ? "Saved, and the rule is remembered." : "Saved.";
    },
    "Could not save that. Try again.",
  );
}

export async function autoMatchNowAction(accountId: string): Promise<Result> {
  return run(
    "autoMatchBankAccount",
    async () => {
      const n = await autoMatchAccount(accountId, await ledgerActor());
      return n ? `${n} line${n === 1 ? "" : "s"} matched.` : "Nothing new matched.";
    },
    "Could not match. Try again.",
  );
}

export async function setRuleActiveAction(ruleId: string, active: boolean): Promise<Result> {
  return run(
    "setBankRuleActive",
    async () => {
      const actor = await ledgerActor();
      await prisma.$transaction(async (tx) => {
        await tx.bankMatchRule.update({ where: { id: ruleId }, data: { active } });
        await audit(tx, { entity: "BankMatchRule", entityId: ruleId, action: active ? "enable" : "disable", ...actor });
      });
      return active ? "Rule on." : "Rule off. Lines it already matched stay as they are.";
    },
    "Could not change the rule. Try again.",
  );
}

export async function syncRazorpayNowAction(fromHistoryStart: boolean): Promise<Result> {
  return run(
    "syncRazorpayNow",
    async () => {
      await ledgerActor();
      if (!razorpayConfigured()) throw new LedgerInputError("Razorpay keys are not set on this server.");
      const to = istDayKey(new Date());
      const from = fromHistoryStart ? `${LEDGER_HISTORY_START}-01` : istDayKey(new Date(Date.now() - 7 * 86_400_000));
      await inngest.send({ name: razorpaySyncRequested.name, data: { from, to } });
      return fromHistoryStart
        ? "Pulling every day since 1 April 2026. This takes a few minutes."
        : "Pulling the last 7 days. This takes a minute.";
    },
    "Could not start the Razorpay pull. Try again.",
  );
}
