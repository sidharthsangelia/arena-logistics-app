import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * lib/tracking/shareLink.ts
 *
 * The receiver's tracking link: /t/ARN261222561382-k3Jd9sQ0xYw2Lm7a
 *
 * The part after the shipment number is an HMAC of it under
 * TRACKING_SHARE_SECRET, so knowing (or guessing) a shipment number is not
 * enough to open its page: every ARN has exactly one valid link and only the
 * server can make it. Nothing is stored, so no schema change; the cost is that
 * one link cannot be revoked on its own. Rotating the secret retires every link
 * at once.
 *
 * Without the secret the feature is off: no link is offered and /t pages 404.
 */

const SIG_LENGTH = 16; // base64url chars, 96 bits

function secret(): string | null {
  const s = process.env.TRACKING_SHARE_SECRET?.trim();
  return s && s.length >= 32 ? s : null;
}

export function shareLinksEnabled(): boolean {
  return secret() !== null;
}

function sign(shipmentNumber: string, key: string): string {
  return createHmac("sha256", key)
    .update(`track-share:v1:${shipmentNumber.toUpperCase()}`)
    .digest("base64url")
    .slice(0, SIG_LENGTH);
}

/** Path of the public page, or null when share links are off. */
export function shareTrackingPath(shipmentNumber: string): string | null {
  const key = secret();
  if (!key) return null;
  return `/t/${shipmentNumber.toUpperCase()}-${sign(shipmentNumber, key)}`;
}

/** The shipment number a link stands for, or null if the link is not genuine. */
export function verifyShareCode(code: string): string | null {
  const key = secret();
  if (!key) return null;
  const match = /^([A-Z0-9]{6,30})-([A-Za-z0-9_-]{16})$/.exec(decodeURIComponent(code).trim());
  if (!match) return null;
  const [, shipmentNumber, given] = match;
  const expected = sign(shipmentNumber, key);
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b) ? shipmentNumber : null;
}
