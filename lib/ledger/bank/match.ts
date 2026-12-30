/**
 * lib/ledger/bank/match.ts
 *
 * How a bank line finds what it settles (docs/adminLedger.md section 8,
 * auto-match rules). PURE MODULE.
 *
 *   1. Amount to the paisa, same direction, within DATE_WINDOW_DAYS.
 *   2. A reference (UTR, Razorpay settlement UTR, cheque number) found in the
 *      line beats a mere amount match.
 *   3. Auto-match only when exactly one candidate is left. Two Rs 5,000
 *      customer payments on the same day are a person's call.
 *   4. Nothing matched: a learned rule may still give the line a kind.
 */

export const DATE_WINDOW_DAYS = 3;

export const LINE_KIND_LABELS = {
  RAZORPAY_SETTLEMENT: "Razorpay settlement",
  CUSTOMER_WALLET_PAYMENT: "Customer payment to wallet",
  PAYMENT_COLLECTION: "Pay at hub collection",
  MANUAL_INVOICE_PAYMENT: "Manual invoice paid",
  UPLOADED_INVOICE_PAYMENT: "Uploaded invoice paid",
  VENDOR_PAYMENT: "Payment to a vendor",
  VENDOR_RECHARGE: "Vendor wallet top-up",
  COD_REMITTANCE: "COD remitted by the courier",
  COD_PAYOUT: "COD paid to a customer",
  CASH_DEPOSIT: "Cash paid into the bank",
  BANK_CHARGES: "Bank charges",
  TRANSFER: "Transfer between our accounts",
  OTHER: "Other",
} as const;
export type LineKind = keyof typeof LINE_KIND_LABELS;

/** Kinds that point at a record; the rest are categories with a note. */
export const RECORD_KINDS: readonly LineKind[] = [
  "RAZORPAY_SETTLEMENT",
  "CUSTOMER_WALLET_PAYMENT",
  "PAYMENT_COLLECTION",
  "MANUAL_INVOICE_PAYMENT",
  "UPLOADED_INVOICE_PAYMENT",
  "VENDOR_PAYMENT",
  "VENDOR_RECHARGE",
];

export const IN_KINDS: readonly LineKind[] = [
  "RAZORPAY_SETTLEMENT",
  "CUSTOMER_WALLET_PAYMENT",
  "PAYMENT_COLLECTION",
  "MANUAL_INVOICE_PAYMENT",
  "UPLOADED_INVOICE_PAYMENT",
  "COD_REMITTANCE",
  "TRANSFER",
  "OTHER",
];
export const OUT_KINDS: readonly LineKind[] = [
  "VENDOR_PAYMENT",
  "VENDOR_RECHARGE",
  "COD_PAYOUT",
  "BANK_CHARGES",
  "TRANSFER",
  "OTHER",
];
/** Cash deposits show as money in on the bank side. */
export const CATEGORY_KINDS_IN: readonly LineKind[] = ["CASH_DEPOSIT", "COD_REMITTANCE", "TRANSFER", "OTHER"];
export const CATEGORY_KINDS_OUT: readonly LineKind[] = ["COD_PAYOUT", "BANK_CHARGES", "TRANSFER", "OTHER"];

export interface MatchCandidate {
  kind: LineKind;
  id: string;
  /** Signed as the bank sees it: positive in, negative out. */
  amount: number;
  day: string; // YYYY-MM-DD
  /** UTRs, cheque numbers and the like, compared without case or spaces. */
  references: string[];
  label: string;
}

export interface LineForMatch {
  day: string;
  amount: number;
  description: string;
  reference: string | null;
}

function dayDiff(a: string, b: string): number {
  return Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;
}

const squash = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Candidates for one line, best first, with whether a reference was seen. */
export function candidatesFor(
  line: LineForMatch,
  all: readonly MatchCandidate[],
  windowDays: number = DATE_WINDOW_DAYS,
): Array<MatchCandidate & { referenceHit: boolean; days: number }> {
  const hay = squash(`${line.description} ${line.reference ?? ""}`);
  return all
    .filter((c) => Math.abs(c.amount - line.amount) < 0.005 && dayDiff(c.day, line.day) <= windowDays)
    .map((c) => ({
      ...c,
      days: dayDiff(c.day, line.day),
      referenceHit: c.references.some((r) => {
        const k = squash(r);
        return k.length >= 6 && hay.includes(k);
      }),
    }))
    .sort((a, b) => Number(b.referenceHit) - Number(a.referenceHit) || a.days - b.days);
}

/** The one candidate safe to match without asking, or null. */
export function autoPick(cands: ReturnType<typeof candidatesFor>): MatchCandidate | null {
  const hits = cands.filter((c) => c.referenceHit);
  if (hits.length === 1) return hits[0];
  if (hits.length === 0 && cands.length === 1) return cands[0];
  return null;
}

/**
 * Lines matched against the same candidate list in one go: each candidate is
 * used at most once, so two identical bank rows cannot both claim one payment.
 */
export function autoMatchAll(
  lines: readonly LineForMatch[],
  all: readonly MatchCandidate[],
): Array<MatchCandidate | null> {
  const used = new Set<string>();
  return lines.map((l) => {
    const pick = autoPick(candidatesFor(l, all.filter((c) => !used.has(`${c.kind}:${c.id}`))));
    if (pick) used.add(`${pick.kind}:${pick.id}`);
    return pick;
  });
}

// ---------------------------------------------------------------------------
// Learned rules
// ---------------------------------------------------------------------------

export interface RuleLike {
  id: string;
  bankAccountId: string | null;
  contains: string;
  direction: "IN" | "OUT" | string;
  active: boolean;
}

export function findRule<T extends RuleLike>(line: LineForMatch & { bankAccountId: string }, rules: readonly T[]): T | null {
  const dir = line.amount >= 0 ? "IN" : "OUT";
  const text = `${line.description} ${line.reference ?? ""}`.toLowerCase();
  return (
    rules
      .filter(
        (r) =>
          r.active &&
          r.direction === dir &&
          (r.bankAccountId == null || r.bankAccountId === line.bankAccountId) &&
          r.contains.trim().length >= 3 &&
          text.includes(r.contains.trim().toLowerCase()),
      )
      // The account's own rule, then the most specific text.
      .sort((a, b) => Number(b.bankAccountId != null) - Number(a.bankAccountId != null) || b.contains.length - a.contains.length)[0] ?? null
  );
}

const STOP = new Set([
  "NEFT", "IMPS", "RTGS", "UPI", "TRANSFER", "TRF", "PAYMENT", "INB", "MB", "BIL", "ONL", "BILLPAY", "FROM", "THE",
  "LTD", "LIMITED", "PVT", "PRIVATE", "INDIA", "BANK", "HDFC", "ICICI", "AXIS", "KOTAK", "SBIN", "YESB", "UTIB",
  "HDFC0", "ICIC0", "CHQ", "CHEQUE", "DEPOSIT", "WITHDRAWAL", "CREDIT", "DEBIT", "ACH", "NACH", "ECS", "SENT", "RECEIVED",
]);

/** A best guess at the word a rule should look for: the longest unusual word. */
export function suggestRuleText(description: string): string {
  const words = description
    .toUpperCase()
    .split(/[^A-Z]+/)
    .filter((w) => w.length >= 4 && !STOP.has(w));
  return words.sort((a, b) => b.length - a.length)[0] ?? "";
}
