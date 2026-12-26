/**
 * utils/delipack.test.ts
 *
 * The Delipack (Delhivery B2B LTL) readings that cost money if they are wrong:
 * the estimate we send, the price we read back and which account priced it,
 * the manifest we book, the ids we persist, and how tracking statuses map.
 *
 * Fixtures marked LIVE are real responses captured on 2026-12-21.
 *
 * Run: node --import tsx --test "utils/*.test.ts"
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  DELIPACK_PRODUCT_NAME,
  DelipackRateInputError,
  buildFreightEstimateBody,
  classifyDelipackRateError,
  mapFreightEstimate,
  readServiceability,
} from "@/lib/delipack/rateShape";
import {
  DelipackBookingDataError,
  buildManifestFields,
  buildPickupBody,
  buildWarehouseBody,
  delipackPhone,
  delipackPickupSlot,
  delipackWarehouseName,
  describeEnvelopeError,
  findUrls,
  isAlreadyExistsMessage,
  joinAccountRef,
  readManifestJobId,
  readManifestStatus,
  readMasterWaybill,
  splitAccountRef,
} from "@/lib/delipack/bookingShape";
import {
  delhiveryTimeToIso,
  mapDelhiveryScan,
  mapLrStatus,
} from "@/lib/delipack/trackShape";
import {
  delipackAccountLabel,
  delipackAccountRequiresInvoiceCopy,
  isDelipackAccountKey,
} from "@/lib/delipack/accountKeys";
import { collapseSourcingAccounts } from "@/lib/rates/sourcingAccounts";
import { brandServiceName } from "@/lib/branding/serviceName";
import type { CanonicalRateRequest } from "@/lib/rate-adapters/core/types";
import type { CanonicalBookingRequest } from "@/lib/booking-adapters/core/types";

const CTX = { vendorId: "delipack", vendorName: "Delipack", accountKey: "delipack-b2b", tatDays: 5 };

function rateRequest(overrides: Partial<CanonicalRateRequest["shipment"]> = {}): CanonicalRateRequest {
  return {
    origin: { city: "Delhi", pincode: "110092", countryCode: "IN" },
    destination: { city: "Mumbai", pincode: "400001", countryCode: "IN" },
    shipment: {
      weight: 45,
      quantity: 3,
      dimensions: { length: 60, width: 40, height: 35, unit: "cm" },
      packages: [
        { quantity: 2, weightKg: 15, lengthCm: 60, widthCm: 45, heightCm: 40 },
        { quantity: 3, weightKg: 4, lengthCm: 29.2, widthCm: 30, heightCm: 30 },
      ],
      declaredValue: 82000,
      ...overrides,
    },
  };
}

/** LIVE: DELIPACKB2B, 110092 → 400001, 3 × 60×40×35, 45 kg, ₹82,000, prepaid. */
const LIVE_ESTIMATE = {
  total: 902.81,
  charged_wt: 56,
  min_charged_wt: 20,
  price_breakup: {
    base_freight_charge: 591.88,
    fuel_surcharge: 98.21,
    fuel_hike: 0,
    insurance_rov: 75,
    oda: { fm: 0, lm: 0 },
    fm: 0,
    lm: 0,
    green: 0,
    pre_tax_freight_charges: 765.09,
    markup: 0,
    gst: 137.72,
    gst_percent: 18,
    other_handling_charges: 0,
    meta_charges: { cod: 0, handling: 0 },
    appointment_charges: 0,
  },
};

/** LIVE: same account, COD ₹5,000. */
const LIVE_COD_ESTIMATE = {
  total: 619.37,
  charged_wt: 20,
  min_charged_wt: 20,
  price_breakup: {
    base_freight_charge: 306,
    fuel_surcharge: 43.89,
    insurance_rov: 75,
    oda: { fm: 0, lm: 0 },
    pre_tax_freight_charges: 524.89,
    gst: 94.48,
    other_handling_charges: 100,
    meta_charges: { cod: 100, handling: 0 },
  },
};

function sum(charges: { amount: number; taxAmount?: number }[], tax: boolean) {
  return Math.round(charges.filter((c) => Boolean(c.taxAmount) === tax).reduce((a, c) => a + c.amount, 0) * 100) / 100;
}

describe("buildFreightEstimateBody", () => {
  it("sends total grams and per-line box dimensions, owner's risk", () => {
    const body = buildFreightEstimateBody(rateRequest());
    assert.equal(body.weight_g, 42000); // 2×15 + 3×4 kg
    assert.deepEqual(body.dimensions, [
      { length_cm: 60, width_cm: 45, height_cm: 40, box_count: 2 },
      { length_cm: 30, width_cm: 30, height_cm: 30, box_count: 3 }, // 29.2 rounded UP
    ]);
    assert.equal(body.payment_mode, "prepaid");
    assert.equal(body.cod_amount, undefined);
    assert.equal(body.inv_amount, 82000);
    assert.equal(body.rov_insurance, false);
  });

  it("prices COD with the collect amount", () => {
    const body = buildFreightEstimateBody(rateRequest({ paymentType: "COD", codAmount: 5000 }));
    assert.equal(body.payment_mode, "cod");
    assert.equal(body.cod_amount, 5000);
  });

  it("refuses what Delhivery would refuse, before calling", () => {
    const bad: CanonicalRateRequest = { ...rateRequest(), origin: { city: "X", pincode: "1100", countryCode: "IN" } };
    assert.throws(() => buildFreightEstimateBody(bad), DelipackRateInputError);
    assert.throws(
      () => buildFreightEstimateBody(rateRequest({ packages: [{ quantity: 1, weightKg: 5, lengthCm: 0, widthCm: 1, heightCm: 1 }] })),
      DelipackRateInputError,
    );
    assert.throws(
      () => buildFreightEstimateBody(rateRequest({ packages: [{ quantity: 1000, weightKg: 1, lengthCm: 1, widthCm: 1, heightCm: 1 }] })),
      DelipackRateInputError,
    );
  });
});

describe("mapFreightEstimate", () => {
  it("quotes the GST-inclusive total, tagged with the account, and its lines add up", () => {
    const [q] = mapFreightEstimate(LIVE_ESTIMATE, CTX);
    assert.equal(q.totalWithTax, 902.81);
    assert.equal(q.totalWithoutTax, 765.09);
    assert.equal(q.productName, DELIPACK_PRODUCT_NAME);
    assert.equal(q.courierId, "delipack-b2b");
    assert.equal(q.tatDays, 5);
    assert.equal(sum(q.charges, false), 765.09);
    assert.equal(sum(q.charges, true), 137.72);
  });

  it("itemises the COD fee once, not again as handling", () => {
    const [q] = mapFreightEstimate(LIVE_COD_ESTIMATE, CTX);
    assert.ok(q.charges.some((c) => c.name === "COD charge" && c.amount === 100));
    assert.equal(sum(q.charges, false), 524.89);
  });

  it("treats a missing or zero total as no quote", () => {
    assert.deepEqual(mapFreightEstimate(null, CTX), []);
    assert.deepEqual(mapFreightEstimate({ ...LIVE_ESTIMATE, total: 0 }, CTX), []);
  });

  it("shows customers only the cheaper account", () => {
    const b2b = mapFreightEstimate(LIVE_ESTIMATE, CTX)[0];
    const north = mapFreightEstimate({ ...LIVE_ESTIMATE, total: 916.88 }, { ...CTX, accountKey: "delipack-north" })[0];
    const shown = collapseSourcingAccounts([north, b2b]);
    assert.equal(shown.length, 1);
    assert.equal(shown[0].courierId, "delipack-b2b");
  });
});

describe("readServiceability", () => {
  const LIVE_400001 = {
    pincode_serviceability_data: [{ pincode: "400001", payment_type: '["Pre-paid", "COD", "Pickup", "Cash", "REPL"]', oda: false }],
  };
  it("serves a listed pincode, and COD only where listed", () => {
    assert.equal(readServiceability(LIVE_400001, { needCod: false }), "served");
    assert.equal(readServiceability(LIVE_400001, { needCod: true }), "served");
    const prepaidOnly = { pincode_serviceability_data: [{ pincode: "1", payment_type: '["Pre-paid"]' }] };
    assert.equal(readServiceability(prepaidOnly, { needCod: true }), "unserved");
    assert.equal(readServiceability({ pincode_serviceability_data: [] }, { needCod: false }), "unserved");
    assert.equal(readServiceability({}, { needCod: false }), "unknown");
  });
});

describe("classifyDelipackRateError", () => {
  it("reads LIVE 'not serviceable' as an unserved lane", () => {
    assert.equal(classifyDelipackRateError(400, "pin: 999999 is not serviceable.").unserviceable, true);
  });
  it("sorts the rest by status", () => {
    assert.equal(classifyDelipackRateError(401, "Unauthorized").kind, "AUTH_ERROR");
    assert.equal(classifyDelipackRateError(429, "").retriable, true);
    assert.equal(classifyDelipackRateError(503, "").retriable, true);
    assert.equal(classifyDelipackRateError(400, "rov_insurance required").retriable, false);
  });
  it("reads the LIVE error envelope", () => {
    assert.equal(
      describeEnvelopeError({ success: false, error: { code: 404, message: "Invalid job id" } }),
      "Invalid job id",
    );
  });
});

// --- BOOKING -----------------------------------------------------------------------

function booking(overrides: Partial<CanonicalBookingRequest> = {}): CanonicalBookingRequest {
  return {
    reference: "shp_1",
    displayReference: "ARN261221000001",
    orderDate: "2026-12-21",
    pickup: {
      contactName: "Ravi Kumar",
      companyName: "Acme Traders",
      phone: "+91 98765 43210",
      line1: "Plot 7, Okhla Phase 2",
      city: "New Delhi",
      state: "Delhi",
      postalCode: "110020",
    },
    delivery: {
      contactName: "Priya Shah",
      phone: "09123456789",
      line1: "12 MG Road",
      line2: "Fort",
      city: "Mumbai",
      state: "Maharashtra",
      postalCode: "400001",
    },
    parcels: [
      { quantity: 2, weightKg: 15, lengthCm: 60, widthCm: 45, heightCm: 40 },
      { quantity: 1, weightKg: 4.5, lengthCm: 29.2, widthCm: 30, heightCm: 30 },
    ],
    totalActualWeightKg: 34.5,
    items: [{ name: "Machine parts", quantity: 3, unitValue: 10000 }],
    declaredValue: 30000,
    payment: { type: "PREPAID" },
    service: { vendorId: "delipack", courierId: "delipack-b2b", productName: "Delhivery" },
    ...overrides,
  };
}

describe("manifest", () => {
  it("builds the LR Delhivery expects", () => {
    const f = buildManifestFields(booking(), "ARENA-110020-abc");
    assert.equal(f.pickup_location_name, "ARENA-110020-abc");
    assert.equal(f.payment_mode, "prepaid");
    assert.equal(f.cod_amount, undefined);
    assert.equal(f.weight, 34500);
    assert.equal(f.dropoff_location.phone, "9123456789");
    assert.equal(f.dropoff_location.address, "12 MG Road, Fort");
    assert.equal(f.shipment_details[0].box_count, 3);
    assert.equal(f.shipment_details[0].order_id, "ARN261221000001");
    assert.deepEqual(f.dimensions[1], { box_count: 1, length: 30, width: 30, height: 30 });
    assert.deepEqual(f.invoices[0], { ewaybill: "", inv_num: "ARN261221000001", inv_amt: 30000, inv_qr_code: "" });
    // Must match the quote (owner's risk) or the bill exceeds the price.
    assert.equal(f.rov_insurance, "False");
  });

  it("carries COD and the e-way bill", () => {
    const f = buildManifestFields(
      booking({ payment: { type: "COD", codAmount: 30000 }, eWayBillNumber: "1234 5678 9012" }),
      "W",
    );
    assert.equal(f.payment_mode, "cod");
    assert.equal(f.cod_amount, 30000);
    assert.equal(f.invoices[0].ewaybill, "123456789012");
  });

  it("refuses unusable data rather than sending it", () => {
    assert.throws(() => buildManifestFields(booking({ declaredValue: 0 }), "W"), DelipackBookingDataError);
    assert.throws(
      () => buildManifestFields(booking({ delivery: { ...booking().delivery, phone: "123" } }), "W"),
      DelipackBookingDataError,
    );
  });
});

describe("warehouse", () => {
  it("names a warehouse from its address, stably", () => {
    const a = delipackWarehouseName(booking());
    assert.match(a, /^ARENA-110020-[0-9a-f]{8}$/);
    assert.equal(a, delipackWarehouseName(booking()));
    const moved = booking({ pickup: { ...booking().pickup, line1: "Plot 9, Okhla Phase 2" } });
    assert.notEqual(a, delipackWarehouseName(moved));
  });

  it("builds the create body", () => {
    const w = buildWarehouseBody(booking());
    assert.equal(w.pin_code, "110020");
    assert.equal(w.address_details.phone_number, "9876543210");
    assert.equal(w.same_as_fwd_add, true);
  });

  it("recognises a duplicate-name refusal", () => {
    assert.ok(isAlreadyExistsMessage("Warehouse with this name already exists"));
    assert.ok(!isAlreadyExistsMessage("phone_number: String does not match expected pattern."));
  });
});

describe("account-scoped ids", () => {
  it("round-trips the account", () => {
    const ref = joinAccountRef("delipack-north", "220110457");
    assert.deepEqual(splitAccountRef(ref), { accountKey: "delipack-north", value: "220110457" });
    assert.deepEqual(splitAccountRef("220110457"), { accountKey: null, value: "220110457" });
    assert.deepEqual(splitAccountRef("other|x"), { accountKey: null, value: "other|x" });
  });
  it("labels accounts for staff only", () => {
    assert.equal(delipackAccountLabel("delipack-north"), "Delipack North account");
    assert.equal(delipackAccountLabel("1284"), null);
    assert.ok(isDelipackAccountKey("delipack-b2b"));
  });
});

describe("reading manifest replies", () => {
  it("finds the job id, falling back to request_id", () => {
    assert.equal(readManifestJobId({ success: true, data: { job_id: "j-1" }, request_id: "r-1" }), "j-1");
    assert.equal(readManifestJobId({ success: true, request_id: "r-1" }), "r-1");
  });

  it("reads done, failed and pending jobs", () => {
    assert.deepEqual(readManifestStatus({ status: "Complete", lrnum: "220110457", wbns: ["W1", "W2"] }), {
      state: "done",
      lrn: "220110457",
      waybills: ["W1", "W2"],
    });
    assert.equal(readManifestStatus({ report: [{ lrn: 220110457 }] }).state, "done");
    const failed = readManifestStatus({ status: "Failed", error: "Pickup location not found" });
    assert.deepEqual(failed, { state: "failed", reason: "Pickup location not found" });
    assert.equal(readManifestStatus({ status: "In Progress" }).state, "pending");
  });

  it("finds the master waybill and label urls", () => {
    assert.equal(readMasterWaybill({ wbns: [{ wbn: "C1", master: false }, { wbn: "M1", master: true }] }), "M1");
    assert.equal(readMasterWaybill({ wbns: ["M2", "C2"] }), "M2");
    assert.deepEqual(findUrls({ data: ["https://a/1.pdf", { url: "https://a/2.pdf" }, "http://x"] }), [
      "https://a/1.pdf",
      "https://a/2.pdf",
    ]);
  });
});

describe("pickup", () => {
  it("asks for later today before the cut-off, next day after, never Sunday", () => {
    // 09:30 IST Monday 21 Dec 2026
    assert.deepEqual(delipackPickupSlot(new Date("2026-12-21T04:00:00Z")), { date: "2026-12-21", time: "11:00:00" });
    // 15:00 IST Monday → Tuesday 10:00
    assert.deepEqual(delipackPickupSlot(new Date("2026-12-21T09:30:00Z")), { date: "2026-12-22", time: "10:00:00" });
    // 16:00 IST Saturday → Monday 10:00
    assert.deepEqual(delipackPickupSlot(new Date("2026-12-26T10:30:00Z")), { date: "2026-12-28", time: "10:00:00" });
  });

  it("counts boxes", () => {
    const b = buildPickupBody(booking(), "W", { date: "2026-12-21", time: "11:00:00" });
    assert.equal(b.expected_package_count, 3);
    assert.equal(b.client_warehouse, "W");
  });

  it("normalises phones", () => {
    assert.equal(delipackPhone("+91 98765 43210"), "9876543210");
    assert.equal(delipackPhone("09876543210"), "9876543210");
  });
});

// --- TRACKING ----------------------------------------------------------------------

describe("tracking", () => {
  it("maps LR statuses so problems are surfaced, not advanced", () => {
    assert.equal(mapLrStatus("PICKED_UP").type, "picked_up");
    assert.equal(mapLrStatus("OFD").type, "out_for_delivery");
    assert.equal(mapLrStatus("DELIVERED").type, "delivered");
    assert.equal(mapLrStatus("UNDEL_REATTEMPT").type, "attempted");
    assert.equal(mapLrStatus("RETURN_DELIVERED").type, "returned");
    assert.equal(mapLrStatus("NOT_PICKED").type, "exception");
    assert.equal(mapLrStatus("SOMETHING_NEW").type, "unknown");
  });

  it("maps Delhivery scan families", () => {
    assert.equal(mapDelhiveryScan("UD", "Manifested"), "booked");
    assert.equal(mapDelhiveryScan("UD", "In Transit", "Shipment picked up"), "picked_up");
    assert.equal(mapDelhiveryScan("UD", "Dispatched"), "out_for_delivery");
    assert.equal(mapDelhiveryScan("UD", "Pending", "Consignee unavailable"), "attempted");
    assert.equal(mapDelhiveryScan("DL", "Delivered"), "delivered");
    assert.equal(mapDelhiveryScan("DL", "RTO"), "returned");
    assert.equal(mapDelhiveryScan("RT", "In Transit"), "returned");
    assert.equal(mapDelhiveryScan("LT", "Lost"), "exception");
  });

  it("reads zone-less scan times as IST", () => {
    assert.equal(delhiveryTimeToIso("2026-10-04T16:48:19"), "2026-10-04T11:18:19.000Z");
    assert.equal(delhiveryTimeToIso("2026-10-04T16:48:19+05:30"), "2026-10-04T11:18:19.000Z");
  });
});

describe("Delipack branding", () => {
  it("never shows their brand in a service name", () => {
    assert.doesNotMatch(brandServiceName("LogiBuddy Surface"), /logi\s?buddy/i);
    assert.doesNotMatch(brandServiceName("Delipack Express"), /deli\s?pack/i);
  });
});

it("arena keeps Delipack on its own card; customers see it merged into Delhivery", async () => {
  const { groupQuotesByCourier, arenaVendorFamily } = await import("../lib/rates/courierGroups");
  const quotes = [
    { vendorId: "shipmozo", productName: "Delhivery Surface 5 Kg", totalWithTax: 300, tatDays: 4 },
    { vendorId: "delipack", productName: "Delhivery", totalWithTax: 900, tatDays: 5 },
  ];
  const customer = groupQuotesByCourier(quotes, { displayName: (q) => q.productName });
  assert.equal(customer.length, 1);
  const arena = groupQuotesByCourier(quotes, {
    displayName: (q) => q.productName,
    familyOverride: arenaVendorFamily,
  });
  assert.equal(arena.length, 2);
  assert.ok(arena.some((g) => g.best.vendorId === "delipack" && g.alternatives.length === 0));
});

it("only the North account needs the invoice file on a manifest", () => {
  assert.equal(delipackAccountRequiresInvoiceCopy("delipack-north"), true);
  assert.equal(delipackAccountRequiresInvoiceCopy("delipack-b2b"), false);
  assert.equal(delipackAccountRequiresInvoiceCopy("aramex-main"), false);
  assert.equal(delipackAccountRequiresInvoiceCopy(null), false);
});
