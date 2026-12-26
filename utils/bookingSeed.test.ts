/**
 * utils/bookingSeed.test.ts
 *
 * Bookings started from a rate card, a past shipment or an address
 * (lib/booking/seed.ts, docs/uiUxReview.md 7.11). These pin what carries
 * over, what does not, and that no seed ever carries a price to charge.
 *
 * Run: node --import tsx --test "utils/*.test.ts"
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  countryNameFor,
  draftLabel,
  formDataFromAddress,
  formDataFromRate,
  formDataFromShipment,
  rateSeedFrom,
  type SeedAddress,
} from "@/lib/booking/seed";
import type { RateQuote, RateRequest } from "@/lib/types";
import type { BookingOrgContext } from "@/types/booking.types";

const SELF: BookingOrgContext["self"] = {
  companyName: "Test Traders",
  contactName: "Asha Rao",
  email: "asha@example.com",
  phone: "9000000000",
  addressLine1: "12 Market Road",
  city: "Gurgaon",
  state: "Haryana",
  country: "India",
  postalCode: "122001",
};

const NO_PROFILE: BookingOrgContext["self"] = {
  companyName: null,
  contactName: null,
  email: null,
  phone: null,
  addressLine1: null,
  city: null,
  state: null,
  country: null,
  postalCode: null,
};

const QUOTE: RateQuote = {
  vendorId: "aramex",
  vendorName: "Aramex",
  productName: "Priority Parcel Express",
  currency: "INR",
  totalWithTax: 4250,
  totalWithoutTax: 3601.69,
  tatDays: 4,
  charges: [],
  courierId: null,
};

function request(over: Partial<RateRequest["shipment"]> = {}): RateRequest {
  return {
    origin: { city: "Gurgaon", pincode: "122001", countryCode: "IN", country: "INDIA" },
    destination: { city: "Dubai", pincode: "00000", countryCode: "AE", country: "UNITED ARAB EMIRATES" },
    shipment: {
      weight: 4,
      quantity: 2,
      dimensions: { length: 30, width: 20, height: 10, unit: "cm" },
      description: "General Cargo",
      packages: [{ quantity: 2, weightKg: 2, lengthCm: 30, widthCm: 20, heightCm: 10 }],
      ...over,
    },
  };
}

const ADDRESS: SeedAddress = {
  label: "Dubai office",
  contactName: "Omar",
  companyName: null,
  contactPhone: "+971500000000",
  contactEmail: null,
  line1: "Sheikh Zayed Road",
  line2: null,
  city: "Dubai",
  state: null,
  postalCode: "00000",
  country: "AE",
};

describe("countryNameFor", () => {
  it("turns ISO codes and shouted names into the picker's name", () => {
    assert.equal(countryNameFor("AE"), "United Arab Emirates");
    assert.equal(countryNameFor("UNITED ARAB EMIRATES"), "United Arab Emirates");
    assert.equal(countryNameFor(""), "");
  });
});

describe("rate seed", () => {
  it("carries the route, the boxes and the picked service", () => {
    const seed = rateSeedFrom(request(), QUOTE, "INTERNATIONAL");
    const data = formDataFromRate(seed, SELF);
    assert.equal(data.mode, "INTERNATIONAL");
    assert.equal(data.consignee?.country, "United Arab Emirates");
    assert.equal(data.consignee?.city, "Dubai");
    assert.equal(data.consignee?.contactName, "");
    assert.equal(data.boxes?.length, 1);
    assert.equal(data.boxes?.[0].quantity, 2);
    assert.equal(data.boxes?.[0].weightKg, 2);
    assert.equal(data.seedRate?.productName, "Priority Parcel Express");
    assert.deepEqual(data.seed, { kind: "rate" });
  });

  it("never selects a service, so nothing is charged from the card", () => {
    const data = formDataFromRate(rateSeedFrom(request(), QUOTE, "INTERNATIONAL"), SELF);
    assert.equal(data.selectedService, null);
  });

  it("uses the saved profile as sender when the pincode matches", () => {
    const data = formDataFromRate(rateSeedFrom(request(), QUOTE, "INTERNATIONAL"), SELF);
    assert.equal(data.consignor?.contactName, "Asha Rao");
    assert.equal(data.pickupSameAsSender, true);
  });

  it("makes a separate pickup address when the rate was asked from another pincode", () => {
    const req = request();
    req.origin = { city: "Noida", pincode: "201301", countryCode: "IN", country: "INDIA" };
    const data = formDataFromRate(rateSeedFrom(req, QUOTE, "INTERNATIONAL"), SELF);
    assert.equal(data.pickupSameAsSender, false);
    assert.equal(data.pickup?.postalCode, "201301");
    assert.equal(data.consignor?.postalCode, "122001");
  });

  it("starts a blank sender at the quoted pincode without a saved profile", () => {
    const data = formDataFromRate(rateSeedFrom(request(), QUOTE, "INTERNATIONAL"), NO_PROFILE);
    assert.equal(data.consignor?.postalCode, "122001");
    assert.equal(data.consignor?.contactName, "");
  });

  it("puts a declared value on a single parcel only, and picks CSB-V at the threshold", () => {
    const one = request({ packages: [{ quantity: 1, weightKg: 2, lengthCm: 30, widthCm: 20, heightCm: 10 }], declaredValue: 30000 });
    const single = formDataFromRate(rateSeedFrom(one, QUOTE, "INTERNATIONAL"), SELF);
    assert.equal(single.boxes?.[0].contents[0].unitValue, 30000);
    assert.equal(single.shipmentType, "CSB5");
    const several = formDataFromRate(rateSeedFrom(request({ declaredValue: 30000 }), QUOTE, "INTERNATIONAL"), SELF);
    assert.equal(several.boxes?.[0].contents[0].unitValue, 0);
  });

  it("books domestic rates to India", () => {
    const req = request();
    req.destination = { city: "Lucknow", pincode: "226001", countryCode: "IN", country: "INDIA" };
    const data = formDataFromRate(rateSeedFrom(req, QUOTE, "DOMESTIC"), SELF);
    assert.equal(data.mode, "DOMESTIC");
    assert.equal(data.consignee?.country, "India");
  });
});

describe("book again", () => {
  const src = {
    shipmentNumber: "ARN000000000001",
    mode: "INTERNATIONAL" as const,
    shipmentType: "CSB4" as const,
    pickupIncluded: true,
    codEnabled: true,
    currency: "INR",
    client: null,
    pickupAddress: { ...ADDRESS, country: "India", city: "Gurgaon", postalCode: "122001" },
    deliveryAddress: ADDRESS,
    billingAddress: null,
    packages: [
      {
        quantity: 1,
        lengthCm: 30,
        widthCm: 20,
        heightCm: 10,
        weightKg: 2,
        contents: [{ description: "Cotton shirts", hsCode: "6205", quantity: 10, unitValue: 500 }],
      },
    ],
  };

  it("copies addresses, boxes and contents", () => {
    const data = formDataFromShipment(src);
    assert.equal(data.consignee?.addressLine1, "Sheikh Zayed Road");
    assert.equal(data.consignee?.country, "United Arab Emirates");
    assert.equal(data.boxes?.[0].contents[0].description, "Cotton shirts");
    assert.deepEqual(data.seed, { kind: "rebook", shipmentNumber: "ARN000000000001" });
  });

  it("carries no price: service and door pickup are chosen again", () => {
    const data = formDataFromShipment(src);
    assert.equal(data.selectedService, null);
    assert.equal(data.firstMile, null);
    assert.equal(data.seedRate, null);
    assert.equal(data.codEnabled, false, "COD is a domestic option only");
  });
});

describe("ship to this address", () => {
  it("makes the entry the receiver and picks the mode from its country", () => {
    const abroad = formDataFromAddress(ADDRESS, SELF, null);
    assert.equal(abroad.mode, "INTERNATIONAL");
    assert.equal(abroad.consignee?.contactName, "Omar");
    assert.equal(abroad.consignor?.contactName, "Asha Rao");
    const home = formDataFromAddress({ ...ADDRESS, country: "India" }, SELF, null);
    assert.equal(home.mode, "DOMESTIC");
  });
});

describe("draftLabel", () => {
  it("names the unfinished booking by where it goes", () => {
    assert.equal(draftLabel({ mode: "INTERNATIONAL", consignee: { city: "Dubai", country: "United Arab Emirates" } }), "Dubai, United Arab Emirates");
    assert.equal(draftLabel({ mode: "DOMESTIC", consignee: { city: "Lucknow", country: "India" } }), "Lucknow");
    assert.equal(draftLabel({}), null);
  });
});
