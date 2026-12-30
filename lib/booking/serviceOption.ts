import type { RateQuote } from "@/lib/types";
import type { ServiceOption } from "@/types/booking.types";

/**
 * Stable identity for a quote — matches ServiceOption.productCode upstream.
 *
 * `courierId` is in the key because Arena staff booking on a customer's behalf
 * see one row per sourcing account (lib/rates/sourcingAccounts.ts), and two
 * Aramex accounts return the same vendor and product name at different prices.
 * Without it those two rows share an identity and picking one selects the
 * other — which, for the account that gets billed, is the exact confusion this
 * whole feature exists to avoid.
 */
export function quoteKey(q: RateQuote): string {
  return `${q.vendorId}-${q.productName}-${q.courierId ?? ""}-${q.totalWithTax}`;
}

/** RateQuote → the slim ServiceOption the booking form persists on select. */
export function quoteToServiceOption(q: RateQuote): ServiceOption {
  return {
    vendorId: q.vendorId,
    vendorName: q.vendorName,
    productCode: quoteKey(q),
    productName: q.productName,
    transitDays: q.tatDays ?? 0,
    price: q.totalWithTax,
    currency: q.currency ?? "INR",
    courierId: q.courierId ?? null,

    // The breakdown travels with the selection. It ends up in
    // Shipment.chargesSnapshot and is what the tax invoice itemises; without
    // it every invoice prints one lump service line for the whole total.
    // Markup is already inside these amounts.
    charges: (q.charges ?? []).map((c) => ({
      name: c.name,
      amount: c.amount,
      currency: c.currency,
      taxAmount: c.taxAmount,
    })),
  };
}
