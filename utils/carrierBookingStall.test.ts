/**
 * When the customer is told their label is delayed.
 * Run: node --import tsx --test utils/carrierBookingStall.test.ts
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  CARRIER_BOOKING_STALL_MINUTES,
  waybillOutlook,
} from "../lib/booking/carrierBookingStall";

const now = new Date("2026-12-22T10:00:00Z");
const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000);

describe("waybillOutlook", () => {
  it("a filed label is ready whatever the status says", () => {
    assert.equal(
      waybillOutlook({ status: "FAILED", hasLabel: true, since: minutesAgo(500), lastActivity: minutesAgo(500), now }),
      "ready",
    );
  });

  it("a fresh pending booking is waiting", () => {
    assert.equal(
      waybillOutlook({ status: "PENDING", hasLabel: false, since: minutesAgo(5), lastActivity: minutesAgo(5), now }),
      "waiting",
    );
  });

  it("a pending booking silent past the window is delayed, even if the sweep never ran", () => {
    const old = minutesAgo(CARRIER_BOOKING_STALL_MINUTES + 1);
    assert.equal(
      waybillOutlook({ status: "PENDING", hasLabel: false, since: old, lastActivity: old, now }),
      "delayed",
    );
  });

  it("an ops retry (recent activity) resets the window", () => {
    assert.equal(
      waybillOutlook({ status: "PENDING", hasLabel: false, since: minutesAgo(600), lastActivity: minutesAgo(2), now }),
      "waiting",
    );
  });

  it("a failed booking is delayed straight away", () => {
    assert.equal(
      waybillOutlook({ status: "FAILED", hasLabel: false, since: minutesAgo(1), lastActivity: minutesAgo(1), now }),
      "delayed",
    );
  });

  it("nothing is promised when no API booking was made", () => {
    assert.equal(
      waybillOutlook({ status: "NOT_REQUIRED", hasLabel: false, since: minutesAgo(900), lastActivity: minutesAgo(900), now }),
      "none",
    );
  });
});
