import assert from "node:assert/strict";
import { test } from "node:test";

import { isLate, sortQueue, waitLabel } from "@/lib/ops/queue";

const now = new Date("2026-12-26T12:00:00Z");
const ago = (hours: number) => new Date(now.getTime() - hours * 3_600_000).toISOString();

test("waits read as minutes, hours, then days", () => {
  assert.equal(waitLabel(ago(0), now), "just now");
  assert.equal(waitLabel(ago(0.5), now), "30 min");
  assert.equal(waitLabel(ago(3), now), "3h");
  assert.equal(waitLabel(ago(47), now), "47h");
  assert.equal(waitLabel(ago(50), now), "2 days");
});

test("a clock slightly ahead never shows a negative wait", () => {
  assert.equal(waitLabel(ago(-1), now), "just now");
});

test("each status has its own idea of late", () => {
  assert.equal(isLate("BOOKED", ago(5), now), true);
  assert.equal(isLate("PROCESSING", ago(5), now), false);
  assert.equal(isLate("DOCUMENTS_PENDING", ago(30), now), false);
});

test("late bookings come first, longest wait first", () => {
  const rows = [
    { id: "processing-20h", status: "PROCESSING" as const, sinceIso: ago(20) },
    { id: "booked-5h", status: "BOOKED" as const, sinceIso: ago(5) },
    { id: "booked-1h", status: "BOOKED" as const, sinceIso: ago(1) },
    { id: "hold-72h", status: "ON_HOLD" as const, sinceIso: ago(72) },
  ];
  assert.deepEqual(
    sortQueue(rows, now).map((r) => r.id),
    ["hold-72h", "booked-5h", "processing-20h", "booked-1h"],
  );
});
