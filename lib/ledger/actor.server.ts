/**
 * The person behind a ledger write: checks the ledger lock, then resolves a
 * display name to stamp on the record (one Clerk call, writes only).
 */

import "server-only";

import { getActorName } from "@/utils/arena-auth";

import { LedgerAccessError, requireLedgerAccess } from "./access.server";

export async function ledgerActor(): Promise<{ userId: string; userName: string | null }> {
  const { userId } = await requireLedgerAccess();
  return { userId, userName: await getActorName(userId) };
}

/** A message for the boss from anything a ledger action throws. */
export function ledgerErrorMessage(error: unknown, fallback: string): { message: string; expected: boolean } {
  if (error instanceof LedgerAccessError) return { message: error.message, expected: true };
  if (error instanceof Error && error.name === "LineDecisionError") return { message: error.message, expected: true };
  if (error instanceof Error && error.name === "LedgerInputError") return { message: error.message, expected: true };
  return { message: fallback, expected: false };
}

export class LedgerInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LedgerInputError";
  }
}
