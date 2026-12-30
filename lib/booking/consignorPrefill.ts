import type { BookingOrgContext, ClientSummary, ConsignorForm } from "@/types/booking.types";
import { clientCompanyName } from "@/lib/clients/clientKind";

export const EMPTY_CONSIGNOR: ConsignorForm = {
  contactName: "",
  companyName: "",
  email: "",
  phone: "",
  addressLine1: "",
  addressLine2: "",
  city: "",
  state: "",
  postalCode: "",
  country: "India",
};

export function selfToConsignor(
  self: BookingOrgContext["self"],
): ConsignorForm {
  return {
    contactName: self.contactName ?? "",
    companyName: self.companyName ?? "",
    email: self.email ?? "",
    phone: self.phone ?? "",
    addressLine1: self.addressLine1 ?? "",
    addressLine2: "",
    city: self.city ?? "",
    state: self.state ?? "",
    postalCode: self.postalCode ?? "",
    country: self.country ?? "India",
  };
}

export function hasSavedProfile(self: BookingOrgContext["self"]): boolean {
  return !!(
    self.contactName ||
    self.addressLine1 ||
    self.companyName ||
    self.email ||
    self.phone
  );
}

/** A client's saved details as the sender block of a booking. */
export function clientToConsignor(client: ClientSummary): ConsignorForm {
  return {
    contactName: client.contactName ?? "",
    // Blank for an individual: a sender with a company name is declared to the
    // carrier as a company. See lib/clients/clientKind.ts.
    companyName: clientCompanyName(client),
    email: client.email ?? "",
    phone: client.phone ?? "",
    addressLine1: client.addressLine1 ?? "",
    addressLine2: "",
    city: client.city ?? "",
    state: client.state ?? "",
    postalCode: client.postalCode ?? "",
    country: client.country ?? "India",
  };
}
