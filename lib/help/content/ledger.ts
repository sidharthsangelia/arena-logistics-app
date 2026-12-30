import "server-only";

import { RATE_LIMIT_POLICIES } from "@/lib/rateLimit";
import { AGING_BUCKETS, LATE_AFTER_DAYS, LEDGER_UNLOCK_HOURS } from "@/lib/ledger/config";
import {
  DEFAULT_TERMS_DAYS,
  TOTAL_TOLERANCE_RUPEES,
  VARIANCE_LIMIT_PERCENT,
  VARIANCE_LIMIT_RUPEES,
  WALLET_GAP_LIMIT_RUPEES,
} from "@/lib/ledger/vendorBills/rules";
import { DATE_WINDOW_DAYS } from "@/lib/ledger/bank/match";
import type { HelpArticle } from "../types";

/**
 * The admin ledger (docs/adminLedger.md). Money material for Arena, so
 * `arena-admin` only. Names vendors freely: no customer ever reads it.
 * Thresholds come from the constants the ledger enforces.
 */

const pin = RATE_LIMIT_POLICIES.ledgerPin;

export const ledgerArticles: HelpArticle[] = [
  {
    slug: "ops-ledger",
    title: "Ledger: are we making money?",
    summary: "Gross margin, what customers owe, vendor bills, bank and cash, and the Excel export.",
    category: "operations",
    order: 18,
    audiences: ["arena-admin"],
    routes: [
      { scope: "arena", path: "/ledger" },
      { scope: "arena", path: "/ledger/shipments" },
      { scope: "arena", path: "/ledger/customers" },
      { scope: "arena", path: "/ledger/reports" },
      { scope: "arena", path: "/ledger/inbox" },
      { scope: "arena", path: "/ledger/vendors" },
      { scope: "arena", path: "/ledger/vendors/[id]" },
      { scope: "arena", path: "/ledger/bills" },
      { scope: "arena", path: "/ledger/bills/new" },
      { scope: "arena", path: "/ledger/bills/[id]" },
      { scope: "arena", path: "/ledger/bank" },
      { scope: "arena", path: "/ledger/bank/[id]" },
    ],
    keywords: ["ledger", "margin", "profit", "loss", "p&l", "pnl", "gross margin", "vendor cost", "aging", "owed", "receivable", "statement", "debit", "credit", "dr", "cr", "tally", "excel", "export", "gst", "pin", "vendor bill", "upload bill", "dispute", "inbox", "payable", "vendor wallet", "recharge", "tds", "credit note", "debit note", "bank", "statement", "reconcile", "razorpay", "settlement", "gateway fee", "cash", "cod", "remittance"],
    updated: "2026.12.27",
    related: ["ops-wallets", "ops-invoices", "ops-bulk-invoice-import"],
    blocks: [
      {
        type: "p",
        text: "The ledger shows whether Arena is making money: what customers paid us minus what vendors charge us, both without GST. It sits beside the books in Tally, not instead of them. It is **gross margin**: rent, salaries and other office costs are not in it, so it is not net profit.",
      },
      {
        type: "callout",
        tone: "info",
        title: "Who can open it",
        text: `Only Arena admins whose user id is on \`LEDGER_ALLOWED_USER_IDS\`, and only after entering the 6 digit PIN. The PIN keeps the ledger open on that device for ${LEDGER_UNLOCK_HOURS} hours; [[button:Lock]] closes it sooner. After ${pin.limit} tries in ${pin.windowMs / 60_000} minutes it waits before taking another. Other admins do not see the **Ledger** link at all.`,
      },
      { type: "heading", text: "Where the numbers come from" },
      {
        type: "table",
        head: ["Figure", "How it is worked out"],
        rows: [
          ["Revenue", "The taxable value on the booking's tax invoice, after coupon and points. Before the invoice exists, the amount paid with GST taken off"],
          ["Vendor cost", "The vendor's bill once it is matched and posted ([[badge:Billed]]). Until then the vendor's price at booking, before our markup and without GST ([[badge:Estimated]])"],
          ["Door pickup", "Its own line, with its own revenue and courier cost"],
          ["Gross margin", "Revenue minus vendor cost. Shown in rupees and as a share of revenue"],
          ["Month", "The month the shipment was booked, in IST. A manual invoice counts in the month it was issued"],
          ["Cancelled", "No revenue. A cancellation fee the vendor still bills counts as cost, so it shows as a loss"],
        ],
      },
      {
        type: "list",
        items: [
          "Manual invoices count as **Off-platform**. Those from a bulk import use the vendor cost saved by the import, so their margin is real and they show as [[badge:Billed]]. Those raised by hand have no cost and show as [[badge:No cost recorded]]: their revenue is listed but left out of margin.",
          "Every total says how much of it is still on estimated cost. A month that looks good on estimates is not confirmed until the vendor bills are in.",
          "Razorpay fees are a cost line of their own each month, without their GST: customers top up a wallet and book from it, so a fee belongs to a top-up, not to one shipment. The overview shows margin before and after them.",
          "GST charged is shown on its own and in the export. It is never part of margin.",
        ],
      },
      { type: "heading", text: "The tabs" },
      {
        type: "table",
        head: ["Tab", "Shows"],
        rows: [
          ["Overview", "This month's margin against the same point last month and all of last month, money owed to us and held in wallets, the last 12 months, loss-making sales and margin by business line"],
          ["Shipments", "Every sale with revenue, cost and margin. Filter by dates, business line, customer type, vendor and state, search by ARN, AWB, customer or country, or group by customer, vendor, destination or business line. Click an ARN for its P&L card"],
          ["Customers", "What each customer owes us, split by age, what we hold in their wallet, and what was billed and received this financial year. Click a name for the statement"],
          ["Inbox", "Everything waiting for a decision, with the decision on the same row. Empty means the books are current"],
          ["Vendors", "What we owe each credit vendor and when, and what sits in each prepaid wallet"],
          ["Vendor bills", "Every bill, its state and its lines. Upload new ones here"],
          ["Bank", "Bank balances from statements, cash in hand, Razorpay money on the way and its fees, COD the courier holds and COD to pay customers"],
          ["Reports", "Download an Excel workbook for any date range"],
        ],
      },
      { type: "heading", text: "Owed to us" },
      {
        type: "list",
        items: [
          "Pay at hub bookings not yet fully collected, uploaded invoices still unpaid, and manual invoices issued but not paid (less any credit note against them).",
          "A pay at hub booking counts even if its collection status was left at not required by mistake, so the ledger can show more owed than **Collections** on the wallets page. Its statement line says **missing from the collections queue**.",
          `Aged from the booking or invoice date: ${AGING_BUCKETS.map((b) => b.label.toLowerCase()).join(", ")}. Anything over ${LATE_AFTER_DAYS} days counts as late.`,
          "A wallet balance is the opposite: money a customer paid in advance that we still hold.",
        ],
      },
      { type: "heading", text: "Uploading a vendor bill" },
      {
        type: "steps",
        items: [
          { title: "Pick the vendor", body: "**Vendor bills** then [[button:Upload a bill]]. The vendor's terms, how it is paid and how its bills come in fill in by themselves." },
          { title: "Pick the kind", body: "Invoice, credit note or debit note. A credit note lowers cost and what we owe." },
          { title: "Type the header", body: "Bill number, date, taxable total and GST. The bill total fills in; change it only if the bill says otherwise. The due date comes from the vendor's terms." },
          { title: "Attach the file", body: "A **PDF** is read by AI in a minute or two. An **Excel or CSV statement** (Delipack sends these) is read at once with the columns saved for that vendor; the first time you may be asked which column is which. Or choose **Lines pasted in** and paste AWB, taxable, GST and total from Excel." },
        ],
      },
      {
        type: "p",
        text: "Each AWB is matched to its shipment, and to the right leg: the main service, the door pickup, or a shipment billed through a bulk manual invoice. The bill then posts by itself when every check passes.",
      },
      {
        type: "table",
        head: ["Check", "If it fails"],
        rows: [
          [`Lines add up to the typed taxable, GST and total (within ₹${TOTAL_TOLERANCE_RUPEES})`, "The bill waits in **Needs review**. Correct the header if you mistyped it, or paste the lines if the reader got one wrong"],
          ["Every AWB is one of our shipments", "The line waits in the Inbox: type the ARN or waybill to match it, or ignore it with a reason"],
          ["No AWB was billed before by this vendor", "The line waits in the Inbox: accept it as a real second charge, or ignore it"],
          ["GST is 18% of taxable", "A warning only; the bill can still post"],
        ],
      },
      { type: "heading", text: "When the bill differs from what we expected" },
      {
        type: "list",
        items: [
          `A line within ₹${VARIANCE_LIMIT_RUPEES} or ${VARIANCE_LIMIT_PERCENT}% of our estimate (whichever is more generous) is accepted by itself.`,
          "A bigger difference waits in the Inbox and the shipment shows [[badge:Dispute]]. Choose **Accept billed** if the vendor is right, or **Raised with vendor** with what you asked them. Either way the billed amount counts until a credit note arrives.",
          "Credit and debit notes are matched but not tested against the estimate: they correct an amount already judged.",
          "A posted bill cannot be edited. **Void** it with a reason and upload it again; the number is freed for the new upload.",
        ],
      },
      { type: "heading", text: "Paying vendors" },
      {
        type: "list",
        items: [
          `**Credit vendors** (all but Shipmozo to start, ${DEFAULT_TERMS_DAYS} day terms): on the vendor's page, [[button:Record payment]] with the amount, TDS withheld, date and reference. It settles the oldest unpaid bills first, so there is nothing to tick. TDS stays 0 until the CA confirms the rate.`,
          "**Prepaid vendors** (Shipmozo to start): set the opening balance once, from the portal, then add each top-up. Bookings come off the wallet by themselves, at the estimate until the bill is posted (paid from the vendor wallet). A cancelled booking takes nothing: the vendor puts it back itself, so do not also type that refund.",
          `Once a week, [[button:Check portal balance]] and type what the vendor's portal shows. A gap over ₹${WALLET_GAP_LIMIT_RUPEES} goes to the Inbox until you say what explains it.`,
          "Any vendor can be switched between prepaid and credit, and given its GSTIN, terms, TDS and low balance warning, with [[button:Edit vendor]].",
        ],
      },
      {
        type: "callout",
        tone: "info",
        title: "AI reader",
        text: "PDF bills are read by OpenAI (`OPENAI_API_KEY`, model in `LEDGER_BILL_MODEL`). It reads AWB lines only, never the header, and the typed totals catch anything it misreads. A very long PDF is refused; upload the vendor's Excel statement instead. Fixed readers for Aramex and Shipmozo bills come once we have a sample of each.",
      },
      { type: "heading", text: "Bank and cash" },
      {
        type: "steps",
        items: [
          { title: "Add the accounts", body: "On **Bank**, [[button:Add account]] once for each bank account, with its balance on 1 April 2026 (or the day you start), and once for cash in hand." },
          { title: "Upload statements", body: "[[button:Upload statement]] with the Excel or CSV from netbanking. The first time, you may be asked which column is the date, the narration and the amounts; it is remembered. Overlapping periods are fine: rows already in are skipped. Old .xls files must be saved as .xlsx first, and PDF statements cannot be read yet. The file is read, not kept." },
          { title: "Let it match", body: `Each line is matched to what it settles when the amount is the same to the paisa, the direction is right and the date is within ${DATE_WINDOW_DAYS} days: a Razorpay settlement, a customer payment, a pay at hub collection, a paid invoice, a vendor payment or top-up. A reference (UTR, cheque number) seen in the narration settles a tie. Two equal candidates wait for you.` },
          { title: "Match the rest", body: "Unmatched lines wait in the **Inbox**. Click a line: pick one of the suggested records, record it as a payment or top-up to a vendor (the payment is made for you), or say what it is: cash paid in, COD remitted by a courier, COD paid to a customer, bank charges, a transfer or something else. Tick **Remember** and every later line with the same word is treated the same way." },
        ],
      },
      {
        type: "table",
        head: ["Figure", "Worked out from"],
        rows: [
          ["Bank balance", "Opening balance plus every statement line since. If a statement's last printed balance disagrees, the account says so: a statement is missing or the opening balance is off"],
          ["Cash in hand", "Opening cash plus pay at hub cash collections, less lines marked **Cash paid into the bank**"],
          ["Razorpay on the way", "Card and UPI top-ups Razorpay has not settled yet. Razorpay's settlement report is pulled every morning; [[button:Pull Razorpay (7 days)]] does it now, and **Since 1 April** fills the history once"],
          ["Settled, not in the bank yet", "Settlements Razorpay paid out that no statement line has matched"],
          ["COD the courier holds", "COD on delivered domestic bookings, less lines marked **COD remitted by the courier**"],
          ["COD to pay customers", "Per customer: COD collected for them, less lines marked **COD paid to a customer**. Also on the Customers tab and in each statement"],
        ],
      },
      { type: "heading", text: "Statements and Dr/Cr" },
      {
        type: "p",
        text: "A statement lists every bill, payment and wallet movement for one customer, newest first, with a running balance in plain words: **Owes us** or **We hold**. Turn on **Show Dr/Cr** to see Debit and Credit columns and the balance as Dr or Cr instead. The switch is remembered on this device.",
      },
      { type: "heading", text: "The Excel export" },
      {
        type: "p",
        text: "**Reports** builds one workbook for the dates you pick: a summary, every sale's P&L, margin by each of the four slices, the sales register with CGST, SGST and IGST, GST by month, vendor bills, GST paid to vendors against GST charged, bank lines, gateway fees by month, and customer balances as of today. Amounts are numbers, so the sheets add up. Tally XML comes later, once the CA gives us ledger names.",
      },
      { type: "heading", text: "Monday summary" },
      {
        type: "p",
        text: "Every Monday at 9:00 IST, each person on the ledger list gets an email: last week's margin and how much is still estimated, the loss-making sales, what is owed to us, gateway fees, vendor bills due that week or overdue, wallets running low, bank lines to match, COD to pay out, and how much waits in the Inbox. The link opens the ledger, which still asks for the PIN.",
      },
      { type: "heading", text: "Setting it up" },
      {
        type: "steps",
        items: [
          { title: "Pick the PIN", body: "Run `npx tsx scripts/ledger-pin-hash.ts 123456` with your own 6 digits. It prints `LEDGER_PIN_HASH` and `LEDGER_SESSION_SECRET`." },
          { title: "Set the environment", body: "Add both, plus `LEDGER_ALLOWED_USER_IDS` (Clerk user ids, comma separated), in every environment. Never store the PIN itself. Changing the hash signs every device out." },
          { title: "Fill in old estimates", body: "Run `npx tsx scripts/ledger-backfill-estimates.ts`, check the counts, then again with `--write`. It freezes the estimated cost on shipments booked since 1 April 2026. Figures on screen do not change; it protects them if the markup method changes later." },
        ],
      },
      {
        type: "callout",
        tone: "tip",
        title: "Not built yet",
        text: "Collections tools (reminders, statements by email, credit limits), Tally XML export once the CA gives ledger names, PDF bank statements, per-shipment COD remittance from the courier's report, and a monthly overheads line for net profit.",
      },
    ],
  },
];
