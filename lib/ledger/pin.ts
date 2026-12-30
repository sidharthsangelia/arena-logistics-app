/**
 * lib/ledger/pin.ts
 *
 * PIN hashing and the signed unlock token for the admin ledger. Node crypto
 * only, no Next.js imports, so the hashing script and the tests use it as is.
 *
 * ── FORMATS ─────────────────────────────────────────────────────────────────
 * LEDGER_PIN_HASH   scrypt:<salt hex>:<hash hex>
 *                   Made by `npx tsx scripts/ledger-pin-hash.ts 123456`. Colons,
 *                   not dollar signs, because dotenv expands "$" in values.
 *
 * Unlock cookie     <userId>.<expires ms>.<pin tag>.<signature>
 *                   HMAC-SHA256 over the first three parts with
 *                   LEDGER_SESSION_SECRET. The pin tag is a short digest of the
 *                   PIN hash, so changing the PIN signs everyone out at once.
 * ────────────────────────────────────────────────────────────────────────────
 */

import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

const KEY_LEN = 32;

export const PIN_PATTERN = /^\d{6}$/;

export function hashPin(pin: string): string {
  if (!PIN_PATTERN.test(pin)) throw new Error("The PIN must be exactly 6 digits.");
  const salt = randomBytes(16);
  const hash = scryptSync(pin, salt, KEY_LEN);
  return `scrypt:${salt.toString("hex")}:${hash.toString("hex")}`;
}

/** Constant time. False for a malformed stored hash rather than throwing. */
export function verifyPin(pin: string, stored: string): boolean {
  if (!PIN_PATTERN.test(pin)) return false;
  const [scheme, saltHex, hashHex] = stored.split(":");
  if (scheme !== "scrypt" || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  if (expected.length !== KEY_LEN) return false;
  const actual = scryptSync(pin, Buffer.from(saltHex, "hex"), KEY_LEN);
  return timingSafeEqual(actual, expected);
}

function pinTag(pinHash: string): string {
  return createHash("sha256").update(pinHash).digest("base64url").slice(0, 10);
}

function sign(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

export function makeUnlockToken(p: {
  userId: string;
  expiresAt: number;
  pinHash: string;
  secret: string;
}): string {
  const payload = `${p.userId}.${p.expiresAt}.${pinTag(p.pinHash)}`;
  return `${payload}.${sign(payload, p.secret)}`;
}

/** True only for an unexpired token, signed by us, for this user and this PIN. */
export function readUnlockToken(
  token: string | undefined,
  p: { userId: string; pinHash: string; secret: string; now: number },
): boolean {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 4) return false;
  const [userId, expires, tag, signature] = parts;
  const payload = `${userId}.${expires}.${tag}`;
  const expected = Buffer.from(sign(payload, p.secret));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return false;
  if (userId !== p.userId) return false;
  if (tag !== pinTag(p.pinHash)) return false;
  const exp = Number(expires);
  return Number.isFinite(exp) && exp > p.now;
}
