/**
 * Makes LEDGER_PIN_HASH for the admin ledger, and a fresh LEDGER_SESSION_SECRET.
 *
 *   npx tsx scripts/ledger-pin-hash.ts 123456
 *
 * Paste both lines into the environment (Vercel and .env.local). Never put the
 * PIN itself anywhere. Changing the hash signs every device out of the ledger.
 */

import { randomBytes } from "node:crypto";

import { hashPin, PIN_PATTERN } from "../lib/ledger/pin";

const pin = process.argv[2] ?? "";
if (!PIN_PATTERN.test(pin)) {
  console.error("Give the PIN as exactly 6 digits: npx tsx scripts/ledger-pin-hash.ts 123456");
  process.exit(1);
}

console.log(`LEDGER_PIN_HASH=${hashPin(pin)}`);
console.log(`LEDGER_SESSION_SECRET=${randomBytes(32).toString("base64url")}`);
