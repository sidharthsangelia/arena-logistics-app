/**
 * utils/bookingPriceCheck.test.ts
 *
 * At Pay the server asks the carrier again and charges its price, never the
 * one the browser posted (lib/booking/requote.server.ts). These pin the two
 * pure pieces that decide it: which fresh quote is "the same service", and
 * when two prices count as the same.
 *
 * Run: node --import tsx --test "utils/*.test.ts"
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { matchQuote, samePrice } from "@/lib/booking/priceCheck";
import { quoteKey, quoteToServiceOption } from "@/lib/booking/serviceOption";
import type { RateQuote } from "@/lib/types";

function quote(over: Partial<RateQuote> = {}): RateQuote {
  return {
    vendorId: "aramex",
    vendorName: "Aramex",
    productName: "Priority Parcel Express",
    currency: "INR",
    totalWithTax: 4250,
    totalWithoutTax: 3601.69,
    tatDays: 4,
    charges: [],
    courierId: null,
    ...over,
  };
}

describe("samePrice", () => {
  it("treats prices equal to the paisa as the same", () => {
    assert.equal(samePrice(4250, 4250), true);
    assert.equal(samePrice(4250.001, 4250), true);
  });

  it("treats any visible difference as a change, up or down", () => {
    assert.equal(samePrice(4250.01, 4250), false);
    assert.equal(samePrice(4249.99, 4250), false);
  });

  it("refuses a doctored price outright", () => {
    assert.equal(samePrice(0, 4250), false);
    assert.equal(samePrice(-100, 4250), false);
  });
});

describe("matchQuote", () => {
  it("finds the chosen service even when its price moved", () => {
    const chosen = quoteToServiceOption(quote({ totalWithTax: 4250 }));
    const fresh = [quote({ totalWithTax: 4399 }), quote({ productName: "Economy", totalWithTax: 3000 })];
    const match = matchQuote(fresh, chosen);
    assert.equal(match?.productName, "Priority Parcel Express");
    assert.equal(match?.totalWithTax, 4399);
  });

  it("does not match on productCode, which carries the price", () => {
    const chosen = quoteToServiceOption(quote({ totalWithTax: 4250 }));
    assert.equal(chosen.productCode, quoteKey(quote({ totalWithTax: 4250 })));
    assert.notEqual(chosen.productCode, quoteKey(quote({ totalWithTax: 4399 })));
    assert.ok(matchQuote([quote({ totalWithTax: 4399 })], chosen));
  });

  it("keeps sourcing accounts apart by courier id", () => {
    const chosen = quoteToServiceOption(quote({ courierId: "acct-b", totalWithTax: 4100 }));
    const fresh = [quote({ courierId: "acct-a", totalWithTax: 3900 }), quote({ courierId: "acct-b", totalWithTax: 4100 })];
    assert.equal(matchQuote(fresh, chosen)?.courierId, "acct-b");
  });

  it("prefers the quote at the price the customer saw, else the cheapest", () => {
    const chosen = quoteToServiceOption(quote({ totalWithTax: 4250 }));
    const atSeen = [quote({ totalWithTax: 4500 }), quote({ totalWithTax: 4250 })];
    assert.equal(matchQuote(atSeen, chosen)?.totalWithTax, 4250);
    const neither = [quote({ totalWithTax: 4500 }), quote({ totalWithTax: 4400 })];
    assert.equal(matchQuote(neither, chosen)?.totalWithTax, 4400);
  });

  it("returns nothing when the carrier no longer offers the service", () => {
    const chosen = quoteToServiceOption(quote());
    assert.equal(matchQuote([quote({ productName: "Economy" })], chosen), null);
    assert.equal(matchQuote([quote({ vendorId: "skart" })], chosen), null);
    assert.equal(matchQuote([], chosen), null);
  });
});
