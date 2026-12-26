/**
 * utils/trackShareLink.server-test.ts
 *
 * The receiver's tracking link (lib/tracking/shareLink.ts) is the only access
 * check on a public page, so these pin that a link verifies only with its own
 * signature, that a guessed or edited one does not, and that the feature is
 * off without a proper secret.
 *
 * Run: node --conditions=react-server --import tsx --test "utils/*.server-test.ts"
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

import { shareLinksEnabled, shareTrackingPath, verifyShareCode } from "@/lib/tracking/shareLink";

const saved = process.env.TRACKING_SHARE_SECRET;
const SECRET = "a".repeat(40);

afterEach(() => {
  if (saved === undefined) delete process.env.TRACKING_SHARE_SECRET;
  else process.env.TRACKING_SHARE_SECRET = saved;
});

const codeOf = (path: string | null) => path!.replace(/^\/t\//, "");

describe("tracking share links", () => {
  it("are off without a secret, or with one shorter than 32 characters", () => {
    delete process.env.TRACKING_SHARE_SECRET;
    assert.equal(shareLinksEnabled(), false);
    assert.equal(shareTrackingPath("ARN261222561382"), null);
    process.env.TRACKING_SHARE_SECRET = "short";
    assert.equal(shareTrackingPath("ARN261222561382"), null);
    assert.equal(verifyShareCode("ARN261222561382-AAAAAAAAAAAAAAAA"), null);
  });

  it("verify their own signature back to the shipment number", () => {
    process.env.TRACKING_SHARE_SECRET = SECRET;
    const path = shareTrackingPath("arn261222561382");
    assert.match(path!, /^\/t\/ARN261222561382-[A-Za-z0-9_-]{16}$/);
    assert.equal(verifyShareCode(codeOf(path)), "ARN261222561382");
  });

  it("refuse a link moved to another shipment, an edited signature, or junk", () => {
    process.env.TRACKING_SHARE_SECRET = SECRET;
    const code = codeOf(shareTrackingPath("ARN261222561382"));
    const sig = code.split("-")[1];
    assert.equal(verifyShareCode(`ARN261222561383-${sig}`), null);
    const flipped = sig.slice(0, -1) + (sig.endsWith("A") ? "B" : "A");
    assert.equal(verifyShareCode(`ARN261222561382-${flipped}`), null);
    assert.equal(verifyShareCode("ARN261222561382"), null);
    assert.equal(verifyShareCode("../../etc-passwd"), null);
  });

  it("stop working when the secret changes", () => {
    process.env.TRACKING_SHARE_SECRET = SECRET;
    const code = codeOf(shareTrackingPath("ARN261222561382"));
    process.env.TRACKING_SHARE_SECRET = "b".repeat(40);
    assert.equal(verifyShareCode(code), null);
  });
});
