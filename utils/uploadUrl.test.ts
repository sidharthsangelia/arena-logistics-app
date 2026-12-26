import { test } from "node:test";
import assert from "node:assert/strict";
import { isUploadedFileUrl } from "@/lib/security/uploadUrl";

test("accepts the hosts our uploader returns", () => {
  for (const url of ["https://abc123.ufs.sh/f/key", "https://utfs.io/f/key", "https://utfs.io/a/app/key"]) {
    assert.equal(isUploadedFileUrl(url), true, url);
  }
});

test("refuses anything a caller could point elsewhere", () => {
  for (const url of [
    "javascript:alert(1)",
    "http://abc123.ufs.sh/f/key",
    "https://169.254.169.254/latest/meta-data",
    "http://localhost:3000/api",
    "https://ufs.sh.evil.com/f/key",
    "https://evilufs.sh/f/key",
    "https://abc.ufs.sh@evil.com/f/key",
    "https://abc.ufs.sh:8443/f/key",
    "",
    null,
    undefined,
    42,
  ]) {
    assert.equal(isUploadedFileUrl(url), false, String(url));
  }
});
