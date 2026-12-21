/**
 * lib/rates/sourcingAccountLabels.ts
 * -----------------------------------------------------------------------------
 * ARENA-STAFF-ONLY names for the sourcing account a quote or shipment rides on,
 * whichever vendor it belongs to. Aramex and Delipack each hold several of our
 * contracts, and the account key is persisted as `courierId`.
 *
 * Every function returns null for an ordinary vendor courier id, so a staff
 * surface can call it unconditionally and render nothing where there is
 * nothing to say. Never call these on a customer surface (carrierBranding.md).
 *
 * No env access: safe in client components.
 */

import { aramexAccountLabel, aramexAccountShortLabel, isAramexAccountKey } from "@/lib/aramex/accountKeys";
import {
  delipackAccountLabel,
  delipackAccountShortLabel,
  isDelipackAccountKey,
} from "@/lib/delipack/accountKeys";

/** e.g. "Aramex (UPS) account", "Delipack North account". */
export function sourcingAccountLabel(courierId: string | null | undefined): string | null {
  return aramexAccountLabel(courierId) ?? delipackAccountLabel(courierId);
}

/** e.g. "UPS account", "North account", for beside a vendor badge. */
export function sourcingAccountShortLabel(courierId: string | null | undefined): string | null {
  return aramexAccountShortLabel(courierId) ?? delipackAccountShortLabel(courierId);
}

/** True when the courier id is one of Arena's internal account keys. */
export function isSourcingAccountKey(courierId: string | null | undefined): boolean {
  return isAramexAccountKey(courierId) || isDelipackAccountKey(courierId);
}
