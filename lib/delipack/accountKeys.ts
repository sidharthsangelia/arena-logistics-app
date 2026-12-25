/**
 * DELIPACK ACCOUNT KEYS AND LABELS
 * -----------------------------------------------------------------------------
 * Delipack (LogiBuddy) gave Arena two Delhivery B2B accounts, and they price
 * the same lane differently: different minimum chargeable weights, different
 * freight and ROV. Both are quoted, the cheaper one is shown to the customer,
 * and the booking goes on the account that quoted. Same model as Aramex
 * (lib/aramex/accountKeys.ts, memory aramex-multi-account).
 *
 * The account key rides on the quote's `courierId`, so it is persisted onto
 * Shipment.selectedCourierId. Keys may be added and retired, NEVER renamed:
 * a renamed key strands every shipment booked under the old one.
 *
 * No environment access here, so client components can import the labels.
 * ./accounts.ts is the half that reads env.
 */

export interface DelipackAccountDefinition {
  /** Stable, persisted onto Shipment.selectedCourierId. Never rename. */
  key: string;
  /** Arena-staff-only wording where the vendor is not otherwise named. */
  adminLabel: string;
  /** Arena-staff-only wording beside a "Delipack" badge. */
  shortLabel: string;
  /**
   * Appended to DELIPACK_USERNAME / DELIPACK_PASSWORD. "" is the unsuffixed
   * pair, which is the main account.
   */
  envSuffix: string;
  /**
   * Delhivery refuses a manifest on this account without the goods invoice
   * attached ("Please upload the mandatory document INVOICE"). Delipack,
   * 2026-11-18: North B2BC requires it, DELIPACKB2B does not.
   */
  requiresInvoiceCopy: boolean;
}

export const DELIPACK_ACCOUNT_DEFINITIONS: readonly DelipackAccountDefinition[] = [
  {
    key: "delipack-b2b",
    adminLabel: "Delipack B2B account",
    shortLabel: "B2B account",
    envSuffix: "",
    requiresInvoiceCopy: false,
  },
  {
    key: "delipack-north",
    adminLabel: "Delipack North account",
    shortLabel: "North account",
    envSuffix: "_NORTH",
    requiresInvoiceCopy: true,
  },
];

function definitionFor(courierId: string | null | undefined) {
  const key = courierId?.trim();
  if (!key) return null;
  return DELIPACK_ACCOUNT_DEFINITIONS.find((d) => d.key === key) ?? null;
}

/** ARENA-STAFF-ONLY. Null for anything that is not a Delipack account key. */
export function delipackAccountLabel(courierId: string | null | undefined): string | null {
  return definitionFor(courierId)?.adminLabel ?? null;
}

/** ARENA-STAFF-ONLY. Null for anything that is not a Delipack account key. */
export function delipackAccountShortLabel(
  courierId: string | null | undefined,
): string | null {
  return definitionFor(courierId)?.shortLabel ?? null;
}

/** True when a stored courier id is one of Arena's Delipack account keys. */
export function isDelipackAccountKey(courierId: string | null | undefined): boolean {
  return definitionFor(courierId) !== null;
}

/** Whether a manifest on this account must carry the goods invoice file. */
export function delipackAccountRequiresInvoiceCopy(accountKey: string | null | undefined): boolean {
  return definitionFor(accountKey)?.requiresInvoiceCopy ?? false;
}
