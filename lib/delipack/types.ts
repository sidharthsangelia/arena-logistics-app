/**
 * lib/delipack/types.ts
 * -----------------------------------------------------------------------------
 * Wire shapes for Delipack's Delhivery-compatible B2B (LTL) API.
 *
 * Delipack's booking guide (hub.delipackexpress.co.in/docs/booking-api.html)
 * says the API is Delhivery's LTL client API with their base URL and their
 * login: same paths, same fields, same `{success, request_id, data}` envelope.
 * Field names below come from Delhivery's developer portal (its "try it"
 * console and parameter tables, 2026-12-21), because the portal publishes no
 * sample responses.
 *
 * CONFIRMED BY A LIVE CALL (2026-12-21, both accounts): login, pincode-service,
 * tat/estimate, freight/estimate, and the error envelope.
 * NOT YET SEEN: the success bodies of manifest, manifest status, lrn/track,
 * label/get_urls, pickup_requests and client-warehouse/create. Those types are
 * optional-everything and read defensively in ./bookingShape.ts and
 * ./trackShape.ts; the first live responses are logged in full.
 */

/** Every response. `data` on success, `error` on failure. */
export interface DelipackEnvelope<T> {
  success?: boolean;
  request_id?: string;
  data?: T;
  error?: { code?: number; message?: string } | string;
  /** Some Delhivery errors put the reason at the top level. */
  message?: string;
}

// --- AUTH ---------------------------------------------------------------------

export interface DelipackLoginData {
  jwt?: string;
}

// --- REFERENCE ----------------------------------------------------------------

/** POST /freight/estimate. Weight in grams, dimensions in cm. */
export interface DelipackFreightEstimateBody {
  dimensions: Array<{
    length_cm: number;
    width_cm: number;
    height_cm: number;
    box_count: number;
  }>;
  weight_g: number;
  source_pin: string;
  consignee_pin: string;
  payment_mode: "prepaid" | "cod";
  cod_amount?: number;
  inv_amount: number;
  /** Owner's risk (false) or carrier's risk (true). Required on the North account. */
  rov_insurance: boolean;
  cheque_payment: boolean;
}

/** Live-confirmed 2026-12-21. Every amount in rupees. */
export interface DelipackFreightEstimateData {
  total?: number;
  charged_wt?: number;
  min_charged_wt?: number;
  price_breakup?: {
    base_freight_charge?: number;
    fuel_surcharge?: number;
    fuel_hike?: number;
    insurance_rov?: number;
    oda?: { fm?: number; lm?: number };
    fm?: number;
    lm?: number;
    green?: number;
    pre_tax_freight_charges?: number;
    markup?: number;
    gst?: number;
    gst_percent?: number;
    other_handling_charges?: number;
    meta_charges?: Record<string, number>;
    appointment_charges?: number;
  };
}

/** Live-confirmed: `{ tat: 5 }`, in days. */
export interface DelipackTatData {
  tat?: number;
}

export interface DelipackPincodeData {
  pincode_serviceability_data?: Array<{
    pincode?: string;
    city?: string;
    state?: string;
    center?: string;
    oda?: boolean;
    payment_type?: string;
  }>;
}

// --- WAREHOUSES ---------------------------------------------------------------

/** POST /client-warehouse/create/ */
export interface DelipackWarehouseBody {
  name: string;
  pin_code: string;
  city?: string;
  state?: string;
  country: string;
  address_details: {
    address: string;
    contact_person?: string;
    phone_number: string;
    email?: string;
  };
  same_as_fwd_add: boolean;
}

// --- LRs ------------------------------------------------------------------------

/**
 * POST /manifest is multipart/form-data. Object fields travel as JSON strings
 * in their form part, exactly as Delhivery's console sends them.
 */
export interface DelipackManifestFields {
  pickup_location_name: string;
  payment_mode: "prepaid" | "cod";
  cod_amount?: number;
  /** Total weight of the LR, grams. */
  weight: number;
  dropoff_location: {
    consignee_name: string;
    address: string;
    city: string;
    state: string;
    zip: string;
    phone: string;
    email?: string;
  };
  shipment_details: Array<{
    order_id: string;
    box_count: number;
    description: string;
    weight: number;
    waybills: string[];
    master: boolean;
  }>;
  dimensions: Array<{ box_count: number; length: number; width: number; height: number }>;
  invoices: Array<{ ewaybill: string; inv_num: string; inv_amt: number; inv_qr_code: string }>;
  rov_insurance: "True" | "False";
  fm_pickup: "True" | "False";
  freight_mode: "fop";
}

/** POST /pickup_requests/ */
export interface DelipackPickupBody {
  client_warehouse: string;
  /** YYYY-MM-DD */
  pickup_date: string;
  /** HH:MM:SS */
  start_time: string;
  expected_package_count: number;
}

/** POST /v2/appointments/lm */
export interface DelipackAppointmentBody {
  lrn: string;
  /** DD/MM/YYYY */
  date: string;
  appointment_slot: string;
  po_number: string[];
  appointment_id: string;
  /** DD/MM/YYYY */
  po_expiry_date: string;
}

// --- PACKAGE TRACKING (Delhivery's own shape, passed through unchanged) ---------

export interface DelhiveryScanDetail {
  Scan?: string;
  ScanDateTime?: string;
  ScanType?: string;
  ScannedLocation?: string;
  Instructions?: string;
  StatusDateTime?: string;
  StatusCode?: string;
}

export interface DelhiveryShipmentData {
  ShipmentData?: Array<{
    Shipment?: {
      AWB?: string;
      ReferenceNo?: string;
      Origin?: string;
      Destination?: string;
      PickUpDate?: string;
      Status?: {
        Status?: string;
        StatusDateTime?: string;
        StatusType?: string;
        StatusLocation?: string;
        Instructions?: string;
        StatusCode?: string;
      };
      Scans?: Array<{ ScanDetail?: DelhiveryScanDetail }>;
    };
  }>;
}
