# Admin ledger: plan

Status: Phases 1, 2 and 3 built 2026-12-26/27 (uncommitted). "Later" items not started. Drafted 2026-12-25.

Phase 1 decisions confirmed 2026-12-26: derive at read time (section 3, no stored journal); manual invoices count in margin as an "Off-platform" business line, bulk imports with their saved vendor cost, hand-raised ones as "no cost recorded"; a sale's month is its booking date (`Shipment.bookedAt`, the tax point). Gateway fee is left at "not tracked" until phase 3. Open question 8 answered from the code: first-mile charges do carry the org markup (createShipment says both prices already have it).

Phase 2 decisions confirmed 2026-12-26: no sample vendor PDFs exist, so PDFs are read by an AI reader (OpenAI, `OPENAI_API_KEY`, model in `LEDGER_BILL_MODEL`) and statements (Delipack) by a spreadsheet reader with a column mapping saved per vendor; lines can always be pasted. Fixed Aramex and Shipmozo parsers wait for one sample bill each. Variance auto-accept is within Rs 20 OR 2%, whichever is more lenient. Only Shipmozo starts prepaid; the rest are credit at 30 days. Changes from section 4: no payment-to-bill allocation table (payments and credit notes settle the oldest bills first, worked out on read), and prepaid wallet deductions are not stored (worked out from the shipments, at billed cost or estimate with GST). A bill posts itself when every blocking check passes. The AI read runs in Inngest with `step.ai.infer` so it is not cut off by the 60 second route limit. Delipack bill lines match bulk imports through the import's key column (LRN), not only the waybill.

Phase 3 decisions confirmed 2026-12-26: Razorpay fees are their own monthly cost line under margin (fees sit on wallet top-ups, not on shipments); COD comes into Arena's bank and Arena pays the customer, so the ledger tracks COD the courier holds and COD owed to each customer; any bank's CSV/XLSX export works through a column mapping saved per account. Statement files are read and fingerprinted, not stored. Razorpay's recon report is pulled daily by Inngest (7 days back) and on demand from 1 April. Bank lines auto-match only when exactly one record fits (amount, direction, 3 days, reference); learned rules can create the vendor payment or top-up from the line. Not yet: PDF statements, old .xls files, per-shipment COD remittance from the courier's report.

Where it lives: `lib/ledger/` (pure maths in `money.ts`, `pnl.ts`, `sales.ts`, `dates.ts`; queries in `*.server.ts`), pages under `app/(arena)/arena-dashboard/ledger/`, API under `app/api/ledger/`, tests in `utils/ledger.test.ts`, help in `lib/help/content/ledger.ts`.

## 1. Goal

One place where the boss sees whether Arena is making money, where the money is, and what needs his attention. It sits beside the CA's Tally books, it does not replace them.

The rule that decides whether it gets used: about 90% of entries post themselves from data the app already holds. People only handle exceptions, through one Inbox.

### Not in scope

- Statutory books, GST returns, balance sheet. Tally stays the official record.
- Office expenses (rent, salary, fuel). The P&L is gross margin and is labelled "gross margin" everywhere so nobody reads it as net profit.
- Collections tools (reminders, customer statements, credit limits). Not now. Keep party balances and aging shaped so they can be added later without a rewrite.
- Month locking. Every change is logged instead.

## 2. Locked decisions

| Topic | Decision |
|---|---|
| Relation to Tally | Alongside. Excel export first, Tally XML later once the CA gives ledger names |
| Money covered | Customer money, vendor costs, bank and cash |
| User | Boss only, does entry and review, laptop and phone equally |
| Access | Arena admin login + boss user id allowlist in env + 6 digit PIN, unlocked 8 hours per device |
| Wording | Plain words by default ("Money in", "Owed to us"), toggle to show Dr/Cr columns |
| Dashboard lead | "Are we making money?": gross margin this month vs last, loss-making shipments |
| Margin slices | Customer/org, vendor/carrier, route/country, business line (intl, domestic, first mile; BA vs standard) |
| Margin before the bill arrives | Estimated cost from booking time, tagged "estimated", trued up when the bill is matched |
| Vendor bills | PDF. Boss picks vendor from a list, types header fields, the app reads AWB lines |
| PDF reading | Hybrid: fixed parsers for Aramex, Delipack, Shipmozo; AI for SpeedoPost, ShipGlobal, sKart and scans |
| Variance | Small differences auto-accepted (start at under Rs 20 or 2%), larger ones go to the Inbox as disputes |
| Credit and debit notes | Same upload flow, bill type picked on upload |
| Vendor payment | Mix: some vendors prepaid wallets, some bill then pay on credit |
| TDS | Unknown. Field built, default 0 until the CA confirms |
| Bank | Razorpay settlements automatic, bank statement upload with auto-match, manual entry for the rest |
| Alerts | Weekly summary only (Monday email) |
| History | Backfill from 1 Apr 2026 (FY start) |
| Volume | 500 to 1,500 AWBs billed per month |

## 3. Architecture choice: derive, do not duplicate

The brainstorm talked about "one journal". On reflection, the recommended shape is different:

- Customer money already lives in append-only records: `WalletTransaction`, `PaymentCollection` (with reversals), `Invoice`, `ManualInvoice` (with revisions), reward and coupon rows, and the frozen prices on `Shipment`. Copying them into a second journal creates two truths that can drift.
- So the ledger **reads** those tables directly for customer money, and only **adds** tables for what does not exist yet: vendors, vendor bills, vendor wallets, bank lines.
- A Dr/Cr journal is generated at read time (for the toggle and for the Tally export later), never stored.

Open: if reads get slow on the dashboard, add a nightly or on-write summary table per month and per party, cached with tags as in the org caching strategy. Not before measuring.

## 4. New data

All names are proposals.

- **Vendor**: legal name, trade name, GSTIN, PAN, state code, `rateVendor` key (links to the app's carrier code, e.g. ARAMEX), payment mode (`PREPAID` or `CREDIT`), payment terms in days, TDS percent (default 0), reader (`ARAMEX_PARSER`, `DELIPACK_PARSER`, `SHIPMOZO_PARSER`, `AI`), active flag. Seeded once with the six vendors.
- **VendorBill**: vendor, type (`INVOICE`, `CREDIT_NOTE`, `DEBIT_NOTE`), bill number, bill date, period from/to, taxable total, GST total, bill total, TDS amount, due date, paid-from (vendor wallet, bank account or unpaid), PDF file, reader used, read status, match status, created by. Unique on vendor + bill number + type, which catches duplicate uploads.
- **VendorBillLine**: bill, AWB as printed, matched shipment (nullable), leg (`MAIN` or `FIRST_MILE`), taxable amount, GST, total, expected cost at match time, variance, status (`MATCHED`, `AUTO_ACCEPTED`, `DISPUTE`, `UNMATCHED`, `RESOLVED`), resolution note.
- **VendorWalletTxn** (prepaid vendors): vendor, type (`RECHARGE`, `DEDUCTION`, `REFUND`, `PORTAL_BALANCE`), amount, date, linked bank line, linked shipment or bill line, note.
- **VendorPayment** (credit vendors): vendor, amount, TDS withheld, date, method, reference, bills it settles, linked bank line.
- **BankAccount**: name, bank, last 4 digits, opening balance on 1 Apr 2026, statement column mapping (saved per bank after the first upload).
- **BankStatementImport** and **BankLine**: date, description, reference/UTR, amount in or out, running balance, match target (wallet top-up, payment collection, Razorpay settlement, vendor payment, vendor recharge, or "other" with a note), match status.
- **RazorpaySettlement**: settlement id, date, gross, fees, GST on fees, net, linked payments. Razorpay fees are a real cost and show on the P&L.
- **LedgerAuditLog**: every create, edit and match by the boss, with before and after values.
- **Shipment.estimatedVendorCost** and **Shipment.estimatedFirstMileCost** (new columns, ex-GST, frozen at booking, admin-only, never shown to tenants).

## 5. Shipment P&L

### Formula

- **Revenue (ex-GST)**: the taxable value on the shipment's tax invoice. Coupon and reward discounts are already netted there (`netPayable`). For a shipment with no invoice yet, derive from `netPayable ?? quotedTotal + firstMileCharge`, minus the GST share.
- **Vendor cost (ex-GST)**: sum of matched `VendorBillLine` taxable amounts for that shipment, both legs, including credit and debit notes. Until a bill is matched, use the estimate.
- **Estimate**: the booking-time vendor price before markup. Today markup is a flat multiply (Mode A in `lib/pricing/markup.ts`), so for old shipments `quotedTotal / (1 + markupPercentApplied / 100)` gives the exact vendor price; the same applies to the first-mile charge (verify markup is applied there too, `lib/booking/firstMile.ts` says it is). From now on, write `estimatedVendorCost` at booking, because the formula breaks if Mode B is ever turned on.
- **Gateway fee**: the Razorpay fee for that payment, when it was paid online.
- **Gross margin** = revenue minus vendor cost minus gateway fee. Shown in Rs and as % of revenue.

GST is left out of margin on both sides. GST charged and GST paid to vendors are shown separately as a GST summary.

### States shown on each shipment

`Estimated` (no bill yet), `Billed` (all legs matched), `Dispute` (a line over the variance limit), `Loss` (margin below zero), `Cancelled` (revenue refunded; any vendor cancellation fee still counts as cost).

### Shipment P&L card

Top line: margin in Rs and %, with the state chip. Below, two columns: what the customer paid (service, first mile, discounts, GST) and what it cost us (main vendor, first-mile vendor, gateway fee), each line showing estimated vs billed when both exist. Footer: links to the invoice, the vendor bill lines and the payment.

### Roll-ups

The same numbers grouped by customer/org, vendor/carrier, destination country or domestic lane, and business line. Each roll-up shows the share of shipments still "estimated", so a month that looks profitable on estimates is visibly unconfirmed.

## 6. Vendor bills

### Upload flow (target: under a minute per bill)

1. Pick vendor from a combobox. Its GSTIN, state, terms, TDS rate and reader fill in.
2. Pick type: invoice, credit note or debit note.
3. Type header: bill number, bill date, period from/to, bill total, GST amount, due date (defaulted from terms), paid-from.
4. Drop the PDF. The vendor's reader extracts AWB lines only.
5. Checks run: lines sum to the typed total (taxable + GST), every AWB exists, GST equals rate times taxable, no AWB already billed on another bill of the same vendor.
6. Lines auto-match to shipments by AWB. Lines within the variance limit are accepted. The rest go to the Inbox.

A failed check never saves silently: the bill sits in "needs review" with the failing lines highlighted.

### Readers

- Fixed parsers for Aramex, Delipack, Shipmozo, in `lib/ledger/vendorBills/parsers/`. Text PDFs only. A parser that cannot read a file falls back to AI.
- AI reader for the rest: send the PDF, ask for structured output (AWB, taxable, GST, total, per line). The model family is not chosen yet: run 3 to 4 real bills through Claude and OpenAI and compare. Keep the call behind one function so switching is a one-file change. Expected cost at this volume: Rs 5 to 200 a month; Rs 500 to 1,000 of prepaid API credit a year is enough (credit expires after 12 months). Set a monthly spend cap in the provider console.
- Needs: one sample PDF per vendor, plus one credit note, before building parsers.

## 7. Prepaid vendor wallets

For each prepaid vendor:

- **Recharge**: matched from a bank line ("SHIPMOZO" in the description), or entered by hand.
- **Deduction**: each booking on that vendor deducts its estimated cost straight away, replaced by the billed amount when the vendor's statement or bill is uploaded.
- **Refund**: cancellations and credit notes add back.
- **App balance** = recharges minus deductions plus refunds.
- **Portal balance check**: the boss types the balance the vendor's portal shows (weekly is enough). The difference between app balance and portal balance is shown; a gap over the variance limit goes to the Inbox. Check per vendor whether its API exposes a wallet balance; if one does, pull it instead.
- Low balance (below a per-vendor threshold) is listed in the weekly summary.

Credit vendors instead show: billed, paid, TDS withheld, owed, and bills due in the next 7 days.

## 8. Bank and cash

- **Razorpay**: settlements pulled automatically (settlement API or webhook), each linked to the wallet top-ups and booking payments inside it. Shows "money on the way" until the settlement lands.
- **Bank statement upload**: CSV or Excel from netbanking; PDF later if a bank only gives PDF. The first upload per bank asks which column is which and saves the mapping.
- **Auto-match rules**: amount plus date within 3 days plus reference (UTR, Razorpay settlement id, cheque number) against payment collections, settlements, vendor payments and vendor recharges. Rules learned from the boss's past choices ("description contains ARAMEX means vendor payment to Aramex").
- **Manual entries** for anything else, with a note.
- **Cash in hand**: built from `PaymentCollection` rows with method CASH, minus cash deposits matched on the bank statement.
- **COD**: amounts couriers have collected but not yet remitted, as "money on the way". Phase 3.

## 9. Pages and UX

Route: `/arena-dashboard/ledger`, tabs:

- **Overview**: gross margin this month vs last (Rs and %), 12-month margin trend, loss-making shipments, money strip (bank, Razorpay on the way, cash, vendor wallets), owed to us (with 30+ days late), we owe (due this week), Inbox count.
- **Inbox**: everything needing a decision, one row each, with the action inline (accept, dispute, match, ignore with reason). Empty means the books are current.
- **Shipments**: P&L table, filters for the four slices and state, click through to the P&L card.
- **Customers**: per org/party balance, invoiced, received, wallet, aging buckets (0-30, 31-60, 61-90, 90+).
- **Vendors**: vendor list, bills, payments or wallet, owed.
- **Vendor bills**: upload, list, review screen.
- **Bank**: accounts, statement upload, unmatched lines.
- **Reports**: Excel export (sales, vendor bills, GST charged vs GST paid, party balances, shipment P&L) for any date range.

UX rules:

- Plain words by default; a "Show Dr/Cr" toggle adds debit and credit columns.
- Every number links to the records behind it.
- One search box: ARN, AWB, party name, bill number, amount.
- Phone: Overview and Inbox first, stacked; upload works from the phone's file picker.
- Shadcn skeletons only on the dynamic parts, page frame and headings render at once, no layout shift.
- React Query for the tables, as on the invoice pages.

## 10. Access

- Existing Arena admin gate, then `LEDGER_ALLOWED_USER_IDS` (comma separated Clerk user ids), then the PIN.
- `LEDGER_PIN_HASH` in env (hash, never the raw PIN). A correct PIN sets a signed httpOnly cookie for 8 hours, bound to the user id.
- 5 wrong tries locks the PIN for 15 minutes (reuse `lib/rateLimit.ts`). Failed attempts go to Sentry.
- One `requireLedgerAccess()` helper called by every ledger page, server action and route handler, not only the layout. Exports and PDF downloads included.
- Sentry on every server action, as elsewhere.

## 11. Weekly summary

Inngest cron every Monday 9:00 IST, email via Resend to the allowlisted user: last week's gross margin and % (with share still estimated), loss-making shipments, owed to us and 30+ late, bills due this week, vendor wallets below threshold, Inbox count, link to the ledger (PIN still required).

## 12. Help docs

The ledger is a new page, so per AGENTS.md it ships with an article in `lib/help/content/` with `routes` for `/arena-dashboard/ledger`, tagged `arena-admin` only (money material), plus a changelog entry tagged `arena-admin`. Vendor names are fine there because it is not a customer block.

## 13. Phases

**Phase 1: auto parts (no typing)**
Access lock, Overview, Shipments P&L on estimates, four margin slices, Customers with aging, Excel export, `estimatedVendorCost` written at booking plus backfill from 1 Apr 2026, weekly summary, help article.

**Phase 2: vendor side**
Vendor master, bill upload and review, three parsers plus AI reader, matching and variance Inbox, credit and debit notes, credit vendor payables, prepaid vendor wallets with portal balance check, TDS field.

**Phase 3: bank and cash**
Razorpay settlements and fees, bank accounts, statement upload with column mapping, auto-match rules, cash in hand, COD on the way.

**Later**
Collections tools (reminders, statements, credit limits), Tally XML export, monthly overheads line for net profit.

## 14. Open questions

1. TDS: does Arena deduct 194C on vendor payments, at what rate per vendor? (CA)
2. AI reader: Claude or OpenAI, after the 3 to 4 bill test.
3. One sample PDF bill and one credit note from each vendor.
4. Which banks and accounts, and what statement formats they export.
5. Payment mode and terms per vendor (which are prepaid, which on credit, how many days).
6. Variance limit: start at Rs 20 or 2%, adjust after the first month of real bills.
7. Does a vendor's API expose its wallet balance (Shipmozo, sKart, ShipGlobal, SpeedoPost)?
8. Confirm first-mile charges carry the org markup, for the backfill formula.
