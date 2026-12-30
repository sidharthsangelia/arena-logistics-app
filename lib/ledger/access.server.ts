/**
 * lib/ledger/access.server.ts
 *
 * Who may open the admin ledger (docs/adminLedger.md section 10). Three locks,
 * in order:
 *
 *   1. Arena admin           utils/arena-auth.ts, same as every money page
 *   2. Allowlisted user      LEDGER_ALLOWED_USER_IDS, comma separated Clerk ids
 *   3. PIN                   LEDGER_PIN_HASH, unlocked for 8 hours per device
 *
 * EVERY ledger page, route handler, server action and export calls
 * getLedgerAccess() or requireLedgerAccess() itself. The layout and proxy.ts
 * only spare people a page that would turn them away; a direct GET to an export
 * URL never passes through either.
 *
 * Missing env fails CLOSED: with no allowlist nobody is allowed, and with no PIN
 * hash or signing secret the PIN can never be entered.
 */

import "server-only";

import { cookies } from "next/headers";
import * as Sentry from "@sentry/nextjs";

import { getArenaAuth } from "@/utils/arena-auth";
import { readUnlockToken } from "./pin";

export const LEDGER_COOKIE = "arena_ledger_unlock";
export { LEDGER_UNLOCK_HOURS } from "./config";

export type LedgerAccess =
  | { state: "forbidden"; userId: string }
  | { state: "not-configured"; userId: string }
  | { state: "locked"; userId: string }
  | { state: "unlocked"; userId: string };

export class LedgerAccessError extends Error {
  constructor(public readonly state: LedgerAccess["state"]) {
    super(
      state === "locked"
        ? "The ledger is locked. Enter your PIN to open it."
        : "You do not have access to the ledger.",
    );
    this.name = "LedgerAccessError";
  }
}

export function ledgerAllowedUserIds(): Set<string> {
  return new Set(
    (process.env.LEDGER_ALLOWED_USER_IDS ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
}

export function ledgerSecrets(): { pinHash: string; secret: string } | null {
  const pinHash = process.env.LEDGER_PIN_HASH?.trim();
  const secret = process.env.LEDGER_SESSION_SECRET?.trim();
  if (!pinHash || !secret || secret.length < 32) return null;
  return { pinHash, secret };
}

/**
 * Admin and allowlisted, PIN aside. Cheap (no cookie read), so the sidebar can
 * ask it on every render to decide whether to show the Ledger link.
 */
export async function canSeeLedger(): Promise<boolean> {
  const arena = await getArenaAuth();
  return arena.isArenaAdmin && ledgerAllowedUserIds().has(arena.userId);
}

/** Never throws: safe while rendering. */
export async function getLedgerAccess(): Promise<LedgerAccess> {
  const arena = await getArenaAuth();
  const userId = arena.userId;
  if (!arena.isArenaAdmin || !ledgerAllowedUserIds().has(userId)) {
    return { state: "forbidden", userId };
  }
  const secrets = ledgerSecrets();
  if (!secrets) return { state: "not-configured", userId };

  try {
    const token = (await cookies()).get(LEDGER_COOKIE)?.value;
    const ok = readUnlockToken(token, { userId, ...secrets, now: Date.now() });
    return { state: ok ? "unlocked" : "locked", userId };
  } catch (error) {
    Sentry.captureException(error, { tags: { location: "getLedgerAccess" } });
    return { state: "locked", userId };
  }
}

/** The gate for every ledger read and write. Throws LedgerAccessError. */
export async function requireLedgerAccess(): Promise<{ userId: string }> {
  const access = await getLedgerAccess();
  if (access.state !== "unlocked") throw new LedgerAccessError(access.state);
  return { userId: access.userId };
}

/** Route handlers: a JSON 401/403 for a refused caller, or null to carry on. */
export async function ledgerRouteGuard(): Promise<Response | null> {
  const access = await getLedgerAccess();
  if (access.state === "unlocked") return null;
  return Response.json(
    { error: access.state === "locked" ? "locked" : "forbidden" },
    { status: access.state === "locked" ? 401 : 403, headers: { "Cache-Control": "no-store" } },
  );
}
