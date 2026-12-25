/**
 * isBookingAdapterError must recognise an adapter error built by another copy
 * of the class: the Next dev server bundled the SpeedoPost adapter and the
 * Inngest job separately, `instanceof` failed, and a permanent error was
 * retried as if it were an unknown crash (2026-12-22).
 */
import assert from "node:assert/strict";
import { it } from "node:test";

import {
  BookingAdapterError,
  isBookingAdapterError,
} from "@/lib/booking-adapters/core/base.booking.adapter";

it("recognises its own class and a look-alike from another bundle", () => {
  assert.equal(isBookingAdapterError(new BookingAdapterError("x", "m")), true);

  class ForeignCopy extends Error {
    retriable = false;
    outcomeUnknown = false;
    constructor(m: string) {
      super(m);
      this.name = "BookingAdapterError";
    }
  }
  const foreign = new ForeignCopy("SpeedoPost no longer lists service provider 1");
  assert.equal(isBookingAdapterError(foreign), true);
  assert.equal(isBookingAdapterError(foreign) && foreign.retriable, false);
});

it("does not mistake other errors for adapter errors", () => {
  assert.equal(isBookingAdapterError(new Error("boom")), false);
  assert.equal(isBookingAdapterError({ name: "BookingAdapterError", retriable: true }), false);
  assert.equal(isBookingAdapterError(null), false);
});

it("only an unknown outcome is flagged as one", () => {
  assert.equal(new BookingAdapterError("x", "m", { retriable: false }).outcomeUnknown, false);
  assert.equal(new BookingAdapterError("x", "m", { retriable: false, outcomeUnknown: true }).outcomeUnknown, true);
});
