import type { Client } from "@/generated/prisma";

/**
 * Only the fields the form shows. The page picks these out rather than
 * passing the loaded record, which carries the client's shipments and quotes
 * (with Prisma Decimals the browser cannot receive). aadhaarEncrypted is
 * never loaded at all (see utils/db.ts).
 */
export type ClientEditFields = Pick<
  Client,
  | "id"
  | "companyName"
  | "companyKind"
  | "contactName"
  | "email"
  | "phone"
  | "addressLine1"
  | "city"
  | "state"
  | "country"
  | "postalCode"
  | "gstin"
  | "panNumber"
  | "aadhaarMasked"
  | "notes"
>;

/** Picks the edit form's fields out of a loaded client record. */
export function clientEditFields(c: ClientEditFields): ClientEditFields {
  return {
    id: c.id,
    companyName: c.companyName,
    companyKind: c.companyKind,
    contactName: c.contactName,
    email: c.email,
    phone: c.phone,
    addressLine1: c.addressLine1,
    city: c.city,
    state: c.state,
    country: c.country,
    postalCode: c.postalCode,
    gstin: c.gstin,
    panNumber: c.panNumber,
    aadhaarMasked: c.aadhaarMasked,
    notes: c.notes,
  };
}
