/**
 * lib/rewards/identity.ts
 *
 * Identity keys for one-time bonus dedupe (rewardsSystem.md section 13).
 *
 * PURE MODULE (node crypto only; the secret is passed in, never read here).
 *
 * PAN and Aadhaar are small enough to brute force from a plain SHA-256, so the
 * hash is an HMAC with a server-only pepper. The raw numbers stay where KYC
 * already keeps them; rewards stores only these hashes.
 */

import { createHmac } from "node:crypto";

const PAN_PATTERN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

export function normalisePan(value: string | null | undefined): string | null {
  const v = (value ?? "").toUpperCase().replace(/\s+/g, "");
  return PAN_PATTERN.test(v) ? v : null;
}

/** Characters 3 to 12 of a GSTIN are the holder's PAN. */
export function panFromGstin(gstin: string | null | undefined): string | null {
  const v = (gstin ?? "").toUpperCase().replace(/\s+/g, "");
  if (v.length !== 15) return null;
  return normalisePan(v.slice(2, 12));
}

export function normaliseAadhaar(value: string | null | undefined): string | null {
  const v = (value ?? "").replace(/\D/g, "");
  return v.length === 12 ? v : null;
}

export function identityHash(kind: "PAN" | "AADHAAR", value: string, secret: string): string {
  return createHmac("sha256", secret).update(`${kind}:${value}`).digest("hex");
}

/**
 * Every identity hash an org carries. A GSTIN's PAN and a typed PAN usually
 * agree, and the set removes the duplicate. Empty when the org has typed in no
 * ID numbers yet, which is what holds a one-time bonus until KYC arrives.
 */
export function orgIdentityHashes(
  ids: { panNumber?: string | null; gstin?: string | null; aadhaar?: string | null },
  secret: string,
): string[] {
  const hashes = new Set<string>();
  for (const pan of [normalisePan(ids.panNumber), panFromGstin(ids.gstin)]) {
    if (pan) hashes.add(identityHash("PAN", pan, secret));
  }
  const aadhaar = normaliseAadhaar(ids.aadhaar);
  if (aadhaar) hashes.add(identityHash("AADHAAR", aadhaar, secret));
  return [...hashes];
}
