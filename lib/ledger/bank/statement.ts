/**
 * lib/ledger/bank/statement.ts
 *
 * Turns a netbanking statement export into bank lines (docs/adminLedger.md
 * section 8). PURE MODULE: the upload route hands it the sheet as a grid of
 * cells, and the tests hand it the layouts real banks use.
 *
 * Banks differ in three ways, all covered by the saved column mapping:
 *   - money in and out as two columns (Withdrawal / Deposit), or one signed
 *     amount, or one amount plus a Dr/Cr column
 *   - dates as 26/12/2026, 26-12-26, 26-Dec-2026, 2026-12-26 or real dates
 *   - 10 to 30 rows of account details above the header, and a summary below
 * The first upload per account guesses the mapping; the boss can correct it
 * and it is saved on the account.
 */

import { round2 } from "../money";

export type Cell = string | number | null;

export interface ColumnMapping {
  date: string;
  description: string;
  reference: string | null;
  /** Two-column layout. */
  debit: string | null;
  credit: string | null;
  /** One-column layout: signed, or unsigned with drCr saying which way. */
  amount: string | null;
  drCr: string | null;
  balance: string | null;
  /** Day first (Indian banks) unless the export says otherwise. */
  dateOrder: "DMY" | "MDY" | "YMD";
}

export interface ParsedBankLine {
  rowNo: number;
  /** "YYYY-MM-DD", the statement's own (IST) calendar day. */
  day: string;
  description: string;
  reference: string | null;
  /** Positive in, negative out. */
  amount: number;
  balance: number | null;
}

const HEADER_SEARCH_ROWS = 40;

const GUESS = {
  date: [/^(txn|transaction|tran|value)?\s*date$/i, /^date$/i, /date/i],
  description: [/narration/i, /description/i, /particulars/i, /^remarks?$/i, /details/i],
  reference: [/(chq|cheque|ref)[\s./]*(no|number)?/i, /reference/i, /utr/i],
  debit: [/withdrawal/i, /^debit( amount)?$/i, /^dr( amount)?$/i, /paid out/i],
  credit: [/deposit/i, /^credit( amount)?$/i, /^cr( amount)?$/i, /paid in/i],
  amount: [/^(transaction )?amount( \(inr\))?$/i, /^amount$/i],
  drCr: [/^(dr ?\/ ?cr|cr ?\/ ?dr|type|debit ?\/ ?credit)$/i],
  balance: [/balance/i],
};

/** The row that looks most like a statement header: a date and money columns. */
export function findHeader(grid: readonly Cell[][]): { row: number; headers: string[] } | null {
  let best: { row: number; headers: string[]; score: number } | null = null;
  for (let r = 0; r < Math.min(grid.length, HEADER_SEARCH_ROWS); r++) {
    const headers = (grid[r] ?? []).map((c) => (typeof c === "string" ? c.replace(/\s+/g, " ").trim() : ""));
    const has = (rules: RegExp[]) => headers.some((h) => h && rules.some((x) => x.test(h)));
    const score =
      (has(GUESS.date) ? 2 : 0) +
      (has(GUESS.description) ? 1 : 0) +
      (has(GUESS.debit) || has(GUESS.amount) ? 1 : 0) +
      (has(GUESS.credit) ? 1 : 0) +
      (has(GUESS.balance) ? 1 : 0);
    if (score >= 4 && (!best || score > best.score)) best = { row: r, headers, score };
  }
  return best ? { row: best.row, headers: best.headers } : null;
}

export function guessMapping(headers: readonly string[]): ColumnMapping | null {
  const used = new Set<string>();
  const pick = (rules: RegExp[]) => {
    for (const x of rules) {
      const h = headers.find((v) => v && !used.has(v) && x.test(v));
      if (h) {
        used.add(h);
        return h;
      }
    }
    return null;
  };
  // Order matters: a "Value Date" must not be taken as the description, and
  // "Balance" must not be read as an amount.
  const date = pick(GUESS.date);
  const balance = pick(GUESS.balance);
  const debit = pick(GUESS.debit);
  const credit = pick(GUESS.credit);
  const amount = debit && credit ? null : pick(GUESS.amount);
  const drCr = amount ? pick(GUESS.drCr) : null;
  const description = pick(GUESS.description);
  const reference = pick(GUESS.reference);
  if (!date || !description || !((debit && credit) || amount)) return null;
  return { date, description, reference, debit, credit, amount, drCr, balance, dateOrder: "DMY" };
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

function ymd(y: number, m: number, d: number): string | null {
  if (y < 100) y += 2000;
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31 && y >= 2000 && y <= 2100)) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** A statement date cell to "YYYY-MM-DD", or null. */
export function parseStatementDate(v: Cell, order: ColumnMapping["dateOrder"] = "DMY"): string | null {
  if (v == null || v === "") return null;
  if (typeof v === "number") {
    // An Excel serial day count that was not stored as a date.
    if (v > 30_000 && v < 80_000) {
      const dt = new Date(Date.UTC(1899, 11, 30) + v * 86_400_000);
      return dt.toISOString().slice(0, 10);
    }
    return null;
  }
  const s = v.trim();
  // ISO, or an exceljs date already turned into "2026-12-26T00:00:00".
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return ymd(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[\s\-/.]([A-Za-z]{3,4})[\s\-/.,]*(\d{2,4})/);
  if (m && MONTHS[m[2].toLowerCase()]) return ymd(+m[3], MONTHS[m[2].toLowerCase()], +m[1]);
  m = s.match(/^([A-Za-z]{3,4})[\s\-/.]?(\d{1,2}),?[\s\-/.]*(\d{2,4})/);
  if (m && MONTHS[m[1].toLowerCase()]) return ymd(+m[3], MONTHS[m[1].toLowerCase()], +m[2]);
  m = s.match(/^(\d{1,4})[-/.](\d{1,2})[-/.](\d{1,4})/);
  if (m) {
    const [a, b, c] = [+m[1], +m[2], +m[3]];
    if (m[1].length === 4) return ymd(a, b, c);
    return order === "MDY" ? ymd(c, a, b) : ymd(c, b, a);
  }
  return null;
}

/** "1,23,456.78", "(500.00)", "500.00 Dr", "-" and blanks. NaN when unreadable. */
export function parseMoney(v: Cell): number {
  if (v == null) return 0;
  if (typeof v === "number") return v;
  let s = v.trim();
  if (s === "" || s === "-" || s === "--") return 0;
  let sign = 1;
  if (/\bdr\.?$/i.test(s)) {
    sign = -1;
    s = s.replace(/\bdr\.?$/i, "");
  } else if (/\bcr\.?$/i.test(s)) {
    s = s.replace(/\bcr\.?$/i, "");
  }
  if (/^\(.*\)$/.test(s.trim())) {
    sign = -1;
    s = s.trim().slice(1, -1);
  }
  const n = Number(s.replace(/[₹,\s]|INR|Rs\.?/gi, ""));
  return Number.isFinite(n) ? sign * n : NaN;
}

export function parseStatement(
  grid: readonly Cell[][],
  headerRow: number,
  headers: readonly string[],
  m: ColumnMapping,
): { lines: ParsedBankLine[]; errors: string[] } {
  const col = (h: string | null) => (h ? headers.indexOf(h) : -1);
  const ci = {
    date: col(m.date),
    description: col(m.description),
    reference: col(m.reference),
    debit: col(m.debit),
    credit: col(m.credit),
    amount: col(m.amount),
    drCr: col(m.drCr),
    balance: col(m.balance),
  };
  const lines: ParsedBankLine[] = [];
  const errors: string[] = [];

  for (let r = headerRow + 1; r < grid.length; r++) {
    const row = grid[r] ?? [];
    const day = parseStatementDate(row[ci.date] ?? null, m.dateOrder);
    // Rows without a date are carried-forward text, separators or the summary.
    if (!day) {
      // A narration that wraps onto the next row: join it to the line above.
      const extra = ci.description >= 0 ? row[ci.description] : null;
      const prev = lines[lines.length - 1];
      const rest = row.filter((c, i) => i !== ci.description && c != null && c !== "");
      if (prev && typeof extra === "string" && extra.trim() && rest.length === 0) {
        prev.description = `${prev.description} ${extra.trim()}`.trim();
      }
      continue;
    }

    let amount: number;
    if (ci.debit >= 0 || ci.credit >= 0) {
      const out = Math.abs(parseMoney(row[ci.debit] ?? null));
      const inn = Math.abs(parseMoney(row[ci.credit] ?? null));
      amount = (Number.isNaN(inn) ? NaN : inn) - (Number.isNaN(out) ? NaN : out);
    } else {
      amount = parseMoney(row[ci.amount] ?? null);
      const dc = ci.drCr >= 0 ? String(row[ci.drCr] ?? "").trim().toLowerCase() : "";
      if (dc.startsWith("d")) amount = -Math.abs(amount);
      else if (dc.startsWith("c")) amount = Math.abs(amount);
    }
    if (Number.isNaN(amount)) {
      errors.push(`Row ${r + 1}: the amount could not be read`);
      continue;
    }
    if (amount === 0) continue;

    const bal = ci.balance >= 0 ? parseMoney(row[ci.balance] ?? null) : NaN;
    const ref = ci.reference >= 0 ? row[ci.reference] : null;
    lines.push({
      rowNo: r + 1,
      day,
      description: String(row[ci.description] ?? "").replace(/\s+/g, " ").trim(),
      reference: ref == null || ref === "" ? null : String(ref).trim(),
      amount: round2(amount),
      balance: Number.isNaN(bal) || (ci.balance < 0) ? null : round2(bal),
    });
  }
  return { lines, errors };
}

/** The same row in two overlapping statements gets the same key. */
export function dedupeKey(l: Pick<ParsedBankLine, "day" | "amount" | "description" | "reference" | "balance">, occurrence = 0): string {
  return [l.day, l.amount.toFixed(2), l.description.toLowerCase(), l.reference ?? "", l.balance?.toFixed(2) ?? "", occurrence].join("|");
}

/**
 * Keys for a whole statement. Two identical rows on the same day (two Rs 500
 * charges with no balance column) are told apart by their order.
 */
export function dedupeKeys(lines: readonly ParsedBankLine[]): string[] {
  const seen = new Map<string, number>();
  return lines.map((l) => {
    const base = dedupeKey(l);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return dedupeKey(l, n);
  });
}
