"use server";

/**
 * Unlock and lock the admin ledger with the 6 digit PIN.
 * See lib/ledger/access.server.ts for the three locks and why each page checks
 * for itself. No types are exported from this file (Next 16 "use server" rule).
 */

import { cookies } from "next/headers";
import * as Sentry from "@sentry/nextjs";

import { getArenaAuth } from "@/utils/arena-auth";
import { checkRateLimit } from "@/lib/rateLimit";
import {
  LEDGER_COOKIE,
  LEDGER_UNLOCK_HOURS,
  ledgerAllowedUserIds,
  ledgerSecrets,
} from "@/lib/ledger/access.server";
import { makeUnlockToken, verifyPin } from "@/lib/ledger/pin";

export async function unlockLedgerAction(
  _prev: { ok: boolean; message: string } | null,
  formData: FormData,
): Promise<{ ok: boolean; message: string }> {
  return Sentry.withScope(async (scope) => {
    scope.setTag("action", "unlockLedger");
    try {
      const arena = await getArenaAuth();
      if (!arena.isArenaAdmin || !ledgerAllowedUserIds().has(arena.userId)) {
        return { ok: false, message: "You do not have access to the ledger." };
      }
      scope.setUser({ id: arena.userId });

      const secrets = ledgerSecrets();
      if (!secrets) {
        return { ok: false, message: "The ledger PIN has not been set up on this server yet." };
      }

      const limit = checkRateLimit("ledgerPin", arena.userId);
      if (!limit.ok) {
        const minutes = Math.ceil(limit.retryAfterSeconds / 60);
        return {
          ok: false,
          message: `Too many tries. Wait ${minutes} minute${minutes === 1 ? "" : "s"} and try again.`,
        };
      }

      const pin = String(formData.get("pin") ?? "").replace(/\D/g, "");
      if (!verifyPin(pin, secrets.pinHash)) {
        Sentry.captureMessage("Ledger PIN: wrong attempt", {
          level: "warning",
          tags: { location: "unlockLedgerAction" },
          user: { id: arena.userId },
        });
        return { ok: false, message: "That PIN is not right." };
      }

      const maxAge = LEDGER_UNLOCK_HOURS * 3600;
      const token = makeUnlockToken({
        userId: arena.userId,
        expiresAt: Date.now() + maxAge * 1000,
        ...secrets,
      });
      (await cookies()).set(LEDGER_COOKIE, token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "strict",
        path: "/",
        maxAge,
      });
      return { ok: true, message: "Unlocked." };
    } catch (error) {
      Sentry.captureException(error);
      return { ok: false, message: "Could not check the PIN. Try again." };
    }
  });
}

export async function lockLedgerAction(): Promise<{ ok: boolean }> {
  return Sentry.withScope(async (scope) => {
    scope.setTag("action", "lockLedger");
    try {
      (await cookies()).delete(LEDGER_COOKIE);
      return { ok: true };
    } catch (error) {
      Sentry.captureException(error);
      return { ok: false };
    }
  });
}
