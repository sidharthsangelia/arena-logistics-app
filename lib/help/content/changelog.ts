import "server-only";

import {
  rewardsCouponsSwitchOn,
  rewardsRedemptionSwitchOn,
  rewardsSwitchOn,
  rewardsTiersSwitchOn,
  rewardsTopUpBonusSwitchOn,
} from "@/lib/rewards/switch";
import { shareLinksEnabled } from "@/lib/tracking/shareLink";
import type { ChangelogEntry, HelpRelease } from "../types";

/**
 * Customer-facing rewards news is listed only once the program is switched on
 * in this deployment, for the same reason as its guide (content/rewards.ts).
 */
const rewardsCustomerEntries: ChangelogEntry[] = rewardsSwitchOn()
  ? [
      {
        kind: "new",
        title: "Earn reward points on every shipment",
        body: "Every booking now earns points worth ₹1 each, unlocked when the shipment is delivered. Rates on the booking form show what each would earn, and bonuses are paid on your first delivery, on milestones and on your anniversary with us. See them on **Wallet** under **Rewards**.",
        audiences: ["standard", "ba"],
        articles: ["rewards"],
      },
      ...(rewardsRedemptionSwitchOn()
        ? [
            {
              kind: "new" as const,
              title: "Use your reward points on a booking",
              body: "On the last step of a booking, turn on **Use reward points** to take them off the total. The most you can use is filled in for you. Your tax invoice shows the points as a discount, and cancelling the booking gives them back.",
              audiences: ["standard", "ba"] as ChangelogEntry["audiences"],
              articles: ["rewards", "invoices"],
            },
          ]
        : []),
      {
        kind: "improved" as const,
        title: "More from your reward points",
        body: "Your booking confirmation, confirmation email and tax invoice now say how many points a booking earns. Your points now sit at the top of every page beside your wallet balance; click them for points on the way and your next milestone. The bell and your email tell you when points unlock, are used or are about to expire, and a weekly summary arrives on Mondays. Boosted points offers show on your dashboard and the **Rewards** tab.",
        audiences: ["standard", "ba"] as ChangelogEntry["audiences"],
        articles: ["rewards", "notifications"],
      },
      ...(rewardsTiersSwitchOn()
        ? [
            {
              kind: "new" as const,
              title: "Reward tiers",
              body: "Each month your account is placed in a tier based on how you ship with us. Higher tiers earn more points per booking and keep them longer. See your tier and what helps on **Wallet** under **Rewards**.",
              audiences: ["standard", "ba"] as ChangelogEntry["audiences"],
              articles: ["rewards"],
            },
          ]
        : []),
      ...(rewardsTopUpBonusSwitchOn()
        ? [
            {
              kind: "new" as const,
              title: "Bonus points on wallet top-ups",
              body: "Larger wallet top-ups now earn bonus reward points, which unlock once you have spent the amount on shipments.",
              audiences: ["standard", "ba"] as ChangelogEntry["audiences"],
              articles: ["rewards", "wallet"],
            },
          ]
        : []),
      ...(rewardsCouponsSwitchOn()
        ? [
            {
              kind: "new" as const,
              title: "Coupons and offers at checkout",
              body: "The last step of a booking now has a **Coupon** box. Type a code, tap an offer made for your account, or keep an offer applied for you. A coupon takes a percentage off or adds bonus points, and your current offers are listed on **Wallet** under **Rewards**.",
              audiences: ["standard", "ba"] as ChangelogEntry["audiences"],
              articles: ["rewards"],
            },
          ]
        : []),
    ]
  : [];

/**
 * What's new. Newest release FIRST.
 *
 * Add an entry in the same commit as any change a user would notice (see the
 * "Help docs" rule in AGENTS.md). One release per day you ship; append to
 * today's release if it already exists. Version is the IST date, "YYYY.MM.DD".
 *
 * Tag each entry with who it matters to. A customer never sees an entry tagged
 * only for Arena staff, and Arena ops never see one tagged only for admins.
 */
export const releases: HelpRelease[] = [
  {
    version: "2026.12.27",
    entries: [
      {
        kind: "new",
        title: "Ledger: bank, cash, Razorpay and COD",
        body: "A new **Bank** tab. Add each bank account and cash in hand with an opening balance, then upload netbanking statements (Excel or CSV). Lines match themselves to Razorpay settlements, customer and pay at hub payments, paid invoices and vendor payments by amount, date and reference; the rest wait in the **Inbox**, where one click records a vendor payment from the line or says what it is, and **Remember** turns that into a rule. Razorpay's settlement report is pulled every morning, so money on the way and gateway fees need no typing; fees are now their own monthly cost line under margin. COD shows what the courier still holds and what we owe each customer, on the Customers tab too. The overview, Monday email and export cover all of it.",
        audiences: ["arena-admin"],
        articles: ["ops-ledger"],
      },
    ],
  },
  {
    version: "2026.12.26",
    entries: [
      {
        kind: "new",
        title: "Ledger: vendor bills, Inbox, payables and vendor wallets",
        body: "Upload vendor bills under **Vendor bills**: type the header, attach the PDF (read by AI), the Excel statement, or paste the lines. Each AWB is matched to its shipment and leg, judged against the booking estimate (within ₹20 or 2% is accepted), and the bill posts itself when its lines add up. Everything else waits in the new **Inbox** with the decision inline. Matched bills replace the estimate, so shipments move to **Billed** or **Dispute**. **Vendors** shows what we owe credit vendors (payments settle the oldest bills first, with TDS) and each prepaid wallet worked out from its opening balance, with a weekly portal balance check. The Overview, the Monday email and the export now cover vendors too. Needs `OPENAI_API_KEY` for PDF reading.",
        audiences: ["arena-admin"],
        articles: ["ops-ledger"],
      },
      {
        kind: "new",
        title: "Ledger: gross margin, what customers owe, Excel export",
        body: "A new **Ledger** page for the admins on the ledger list, behind a 6 digit PIN. **Overview** answers whether we are making money: this month's gross margin against last month, the last 12 months, loss-making sales and margin by business line. **Shipments** shows revenue, vendor cost and margin for every sale, filtered or grouped by customer, vendor, destination or business line. **Customers** shows what each owes us by age, wallets held and a statement with a Dr/Cr switch. **Reports** downloads it all as Excel. Vendor cost is the booking-time price until vendor bills are read, and is marked as estimated. A summary email goes out every Monday. Needs `LEDGER_ALLOWED_USER_IDS`, `LEDGER_PIN_HASH` and `LEDGER_SESSION_SECRET`.",
        audiences: ["arena-admin"],
        articles: ["ops-ledger"],
      },
      {
        kind: "improved",
        title: "A new look",
        body: "Every page has a cleaner design with clearer text, calmer colours and one main action per screen. The dashboard opens on what needs you, rates mark the best value, and the booking form keeps a running summary beside it. Everything is in the same place as before.",
        audiences: ["standard", "ba"],
        articles: ["welcome"],
      },
      {
        kind: "new",
        title: "Overview opens on what is waiting",
        body: "The Overview starts with **Waiting on us**: bookings that need a person, longest overdue first, with how long each has waited. **Update status** now shows the journey as steps, and cancelling asks you to confirm.",
        audiences: ["arena-ops", "arena-admin"],
        articles: ["ops-start-here", "ops-international-bookings"],
      },
      {
        kind: "fixed",
        title: "Overview links and booking times",
        body: "The Overview's rate card, organisation and KYC links opened pages that no longer exist; they now go to the right place. Times on the booking page and the month's figures follow India time.",
        audiences: ["arena-ops", "arena-admin"],
        articles: ["ops-start-here"],
      },
      {
        kind: "improved",
        title: "Clear messages after every action",
        body: "Saving details, uploading documents, topping up, applying a coupon and exporting clients now confirm what happened in a short message, or say what went wrong. If your booking progress could not be saved, we tell you before you leave the page.",
        audiences: ["standard", "ba"],
      },
      ...(shareLinksEnabled()
        ? [
            {
              kind: "new" as const,
              title: "Share tracking with your receiver",
              body: "Each shipment page now has **Copy tracking link**. Send it to your receiver and they can follow the parcel without an account. It shows the journey and carrier scans, never your prices, account, names or addresses.",
              audiences: ["standard", "ba"] as ChangelogEntry["audiences"],
              articles: ["tracking"],
            },
          ]
        : []),
      {
        kind: "improved",
        title: "Track straight from a shipment",
        body: "A **Track** button under the tracking number on each shipment page opens tracking already searched for that shipment.",
        audiences: ["standard", "ba"],
        articles: ["tracking", "shipment-details"],
      },
      {
        kind: "improved",
        title: "Help beside the tricky steps",
        body: "Booking steps that need a decision, such as customs category, chargeable weight, documents and door pickup, now have a small **?** beside the heading. It opens that guide in a side panel without leaving the form.",
        audiences: ["standard", "ba"],
        articles: ["using-help"],
      },
      {
        kind: "improved",
        title: "Copy any number in one click",
        body: "Shipment numbers, tracking numbers and invoice numbers now have a copy icon beside them, on the shipments list, the shipment page, tracking and invoices.",
        audiences: ["standard", "ba"],
        articles: ["using-help"],
      },
      {
        kind: "new",
        title: "Book straight from a rate",
        body: "Rate cards now have a **Book** button. It opens the booking form with the route and boxes filled in, and shows the service you picked first on the Rates step as **Your rate**. **Book again** on a shipment page and **Ship to this address** in the address book start a booking the same way. If you have an unfinished booking, you are asked before it is replaced.",
        audiences: ["standard", "ba"],
        articles: ["international-rates", "book-international", "shipment-details", "address-book"],
      },
      {
        kind: "improved",
        title: "The price is checked with the carrier when you pay",
        body: "When you press Pay, we now confirm the price with the carrier and charge exactly that. If it changed since you picked the rate, nothing is charged until you accept the new price.",
        audiences: ["standard", "ba"],
        articles: ["prices-and-tax"],
      },
      {
        kind: "improved",
        title: "Bookings are charged the carrier's price, checked at payment",
        body: "`createShipmentAction` used to charge the service and door pickup prices the browser sent, after checking only that they were numbers, so an edited request could book for ₹0. It now re-quotes the chosen service (matched on vendor, product and courier id, with the org markup applied on the server) and the door pickup leg, charges that, and refuses with no charge when the price differs, the service is gone or the carrier does not answer within 30 seconds. Failed re-quotes go to Sentry as warnings. Pay now takes a few seconds longer and makes one extra carrier call per leg. See `lib/booking/requote.server.ts`.",
        audiences: ["arena-admin"],
        articles: ["prices-and-tax"],
      },
      {
        kind: "improved",
        title: "Search your address book",
        body: "The [Address Book](app:/addressbook) has a search box that filters by name, contact, street or country.",
        audiences: ["standard"],
        articles: ["address-book"],
      },
      {
        kind: "new",
        title: "Receiver tracking links (off until switched on)",
        body: "With `TRACKING_SHARE_SECRET` set (32 characters or more), customers get **Copy tracking link** on their shipment pages. The link opens a public page under `/t/` that needs no login and shows status, journey, carrier scans, route cities, weight and pieces, with no prices, names, addresses, service name or the text of our own status notes. Each link is signed, so a shipment number alone opens nothing. Links do not expire one by one; changing the secret retires all of them. Drafts and unpaid bookings have no link. Answers are held for five minutes so a busy link does not hammer carrier APIs.",
        audiences: ["arena-admin"],
        articles: ["ops-status-and-tracking"],
      },
    ],
  },
  {
    version: "2026.12.25",
    entries: [
      ...rewardsCustomerEntries,
      {
        kind: "improved",
        title: "Download label gets the Arena label",
        body: "Where a shipment has an Arena label as well as the carrier's, the **Download label** button at the top of the shipment page now downloads the Arena one. Both carry the same waybill and barcode, and both are still under **Documents**.",
        audiences: ["standard", "ba"],
        articles: ["shipping-labels"],
      },
      {
        kind: "new",
        title: "Reward points, first release (off until switched on)",
        body: "Bookings can now earn reward points: pending at booking, unlocked on delivery (and full payment for pay at hub), voided on cancellation or write-off. Welcome, milestone and anniversary bonuses, yearly expiry, a daily catch-up and ledger check. Customers get a **Rewards** tab on their wallet and **Earn about ₹X** on booking rates; admins get a **Rewards** card on each account. Nothing happens until `REWARDS_ENABLED` and `REWARDS_PROGRAM_START` are set. Spending points comes next.",
        audiences: ["arena-admin"],
        articles: ["ops-rewards"],
      },
      {
        kind: "new",
        title: "Spending reward points at checkout (off until switched on)",
        body: "Customers can take points off a booking on the review step, within a per-mode minimum and percentage cap and a margin guard of half the markup, once their balance reaches 50. Everything is re-checked in the booking transaction, the wallet is charged the net, pay at hub collections chase the net, and the tax invoice prints a **Discount (reward points)** line that lowers taxable value. Cancelling returns the points. Needs `REWARDS_REDEMPTION_ENABLED` on top of `REWARDS_ENABLED`; switch it on only after CA sign-off on the GST treatment.",
        audiences: ["arena-admin"],
        articles: ["ops-rewards"],
      },
      {
        kind: "new",
        title: "Coupons (off until switched on)",
        body: "Admins can create percent off and bonus points coupons under **Coupons**: public codes, offers for chosen accounts, and auto-applied offers, with rules for account type, mode, countries, minimum total, first booking, dates and use limits. Saving, switching on and changing the account list ask you to confirm it is you, and every change is recorded. At checkout the coupon comes off before points, inside the same margin guard, is re-checked and counted under a lock in the booking transaction, prints as its own discount line on the tax invoice, and is given back on cancellation. Customers see none of it until `REWARDS_COUPONS_ENABLED` is set; switch it on only after CA sign-off.",
        audiences: ["arena-admin"],
        articles: ["ops-rewards"],
      },
      {
        kind: "improved",
        title: "Reward points on pay at hub bookings",
        body: "Once customers can spend reward points or use coupons, a booking that used them shows the discount and what the customer pays under its total. The amount to collect is already net of both.",
        audiences: ["arena-ops"],
        articles: ["ops-pay-on-arrival"],
      },
      {
        kind: "new",
        title: "Rewards admin: overview, settings, campaigns, tiers",
        body: "**Coupons** in the sidebar is now **Rewards**, with four tabs. **Overview** shows outstanding points as a liability, what is pending and expiring, monthly issue, use and expiry, and cost against markup. **Settings** edits every number as a draft, simulates it on real bookings, and publishes it as a version after you confirm it is you. **Campaigns** run time-boxed points multipliers with an optional banner. Each account's **Rewards** card now shows tier, pin and score, and lets you adjust points and pin a tier. Tiers need `REWARDS_TIERS_ENABLED`, the top-up bonus `REWARDS_TOPUP_BONUS_ENABLED`.",
        audiences: ["arena-admin"],
        articles: ["ops-rewards"],
      },
      {
        kind: "new",
        title: "Customer payment tick on manual wallet credits",
        body: "When adding money by hand, tick **This is a customer payment** for money the customer paid us. Only those credits, and Razorpay top-ups, can earn the reward points top-up bonus.",
        audiences: ["arena-admin"],
        articles: ["ops-wallets"],
      },
      {
        kind: "new",
        title: "Credit notes for cancelled bookings (off until switched on)",
        body: "With `INVOICE_CREDIT_NOTES_ENABLED` set, a booking still cancelled a day after ops cancel it gets a credit note reversing its tax invoice, numbered in the `ARNCN` series, and the invoice is marked cancelled. Waits on CA sign-off.",
        audiences: ["arena-admin"],
        articles: ["ops-invoices"],
      },
    ],
  },
  {
    version: "2026.12.22",
    entries: [
      {
        kind: "improved",
        title: "Delayed labels now tell you what to do",
        body: "If a shipping label cannot be issued automatically, or has not arrived within an hour, you now get a notification and the shipment page says so instead of promising it in a minute. This covers domestic and international shipments. Your booking and payment stay safe, nothing is cancelled, and **Tell our team** gets a person to finish it, or you can email us from the same place.",
        audiences: ["standard", "ba"],
        articles: ["shipping-labels"],
      },
      {
        kind: "improved",
        title: "No more bookings stuck at pending, domestic or export",
        body: "Every 15 minutes, any paid booking still waiting on its courier or carrier after an hour is marked failed and raises a critical notification, so a job that never ran no longer hides. Customers can press **Tell our team** on a delayed label, which raises one too. The customer is sent a notification that their label is delayed, with no cause named. Orders sent to a vendor that can't be asked whether they landed (SpeedoPost, Delipack, and every export vendor) are no longer sent again after an unanswered attempt: check the vendor panel, then **Book with courier** or **Book with carrier**. Vendor calls now time out well inside the job's limit; the Aramex booking timeout moved from 90 to 50 seconds.",
        audiences: ["arena-ops", "arena-admin"],
        articles: ["ops-domestic-bookings", "ops-carrier-auto-booking", "ops-notifications"],
      },
      {
        kind: "improved",
        title: "Download your label and invoice from the top of the shipment page",
        body: "Two buttons at the top of every shipment page download the shipping label and the tax invoice, so there is no scrolling to Documents. Each reads pending until its file is ready.",
        audiences: ["standard", "ba"],
        articles: ["shipping-labels"],
      },
      {
        kind: "improved",
        title: "Some rates ask for your invoice up front",
        body: "A few freight rates are only accepted by the carrier with a copy of your invoice. If you pick one, the Rates step asks you to upload it there, or you can choose another rate. Your booking no longer gets stuck after payment for a missing invoice.",
        audiences: ["standard", "ba"],
        articles: ["book-domestic"],
      },
      {
        kind: "fixed",
        title: "SpeedoPost books every service it quotes, and errors say what really happened",
        body: "SpeedoPost quotes some freight services that its own service list leaves out, such as Delhivery B2B 6CFT, and those bookings failed after payment. They now book. A booking that fails before its order goes out, or that the vendor refuses outright, now shows that error and can be retried at once, instead of being reported as an order sent with no answer.",
        audiences: ["arena-ops", "arena-admin"],
        articles: ["ops-domestic-bookings"],
      },
      {
        kind: "fixed",
        title: "SpeedoPost waits a minute after creating its pickup warehouse",
        body: "A SpeedoPost booking now pauses about a minute between registering the pickup warehouse and placing the order, so the order does not reach a courier that has not yet been told about the address. SpeedoPost labels arrive about a minute later as a result.",
        audiences: ["arena-ops", "arena-admin"],
        articles: ["ops-domestic-bookings"],
      },
      {
        kind: "fixed",
        title: "Delipack bookings attach the invoice and wait for new pickup addresses",
        body: "Delipack North bookings now attach the customer's uploaded invoice, which Delhivery requires on that account. Customers who pick a North rate without an invoice are asked to upload one on the Rates step or choose another rate, and the booking is refused at payment without it, so these no longer reach ops. The first booking from a new pickup address now waits about a minute after registering it, and a \"has not been configured\" refusal is retried on its own.",
        audiences: ["arena-ops", "arena-admin"],
        articles: ["ops-domestic-bookings"],
      },
    ],
  },
  {
    version: "2026.12.21",
    entries: [
      {
        kind: "new",
        title: "Delipack now books, labels and tracks",
        body: "Delipack moved to its Delhivery-compatible B2B API, so its \"Delhivery\" rates can now be booked. A paid booking registers the pickup address, creates the LR, files the label and asks for the pickup on its own, and tracking moves the status from Delhivery's scans. Both Delipack accounts are priced and the cheaper is shown; the booking goes on the account that quoted, shown as **Vendor account** on the booking. The Courier card adds **LR copy**, **Proof of delivery** and **Re-print label**. In the rate calculator and the booking form, staff see Delipack on its own **Delhivery Freight (Delipack)** card with both accounts, instead of folded into the Delhivery card.",
        audiences: ["arena-ops", "arena-admin"],
        articles: ["ops-domestic-bookings", "ops-integrations", "ops-rates"],
      },
      {
        kind: "new",
        title: "Delhivery freight for heavier domestic shipments",
        body: "Domestic bookings can now be placed on Delhivery's part-truckload freight service, with a pickup arranged for you, the label ready to print and tracking on the shipment page. It is priced on a minimum chargeable weight, so it suits heavier, multi-box consignments best.",
        audiences: ["standard", "ba"],
      },
    ],
  },
  {
    version: "2026.12.20",
    entries: [
      {
        kind: "new",
        title: "Bulk invoices from a vendor sheet",
        body: "**Invoices > Bulk import** turns a vendor's shipment sheet, such as Delipack's monthly bill summary, into one GST invoice per shipment. Choose which customer each block of rows is billed to, set a markup per charge in rupees or percent, check every row, and issue them all in one numbered run. Column choices and charge names are remembered for the vendor's next file. PDFs are made when you download a range of invoice numbers as a ZIP.",
        audiences: ["arena-admin"],
        articles: ["ops-bulk-invoice-import"],
      },
    ],
  },
  {
    version: "2026.11.26",
    entries: [
      {
        kind: "improved",
        title: "A new sign-in page",
        body: "Sign in, create account and workspace setup share one cleaner look, with the Arena emblem and a short summary of what you can do here. The sign-in form now matches the rest of the app. Setting up a workspace shows the steps to your first booking, and its **Workspace ID** field no longer shows a web address in front of it.",
        audiences: ["standard", "ba", "arena-ops", "arena-admin"],
      },
      {
        kind: "improved",
        title: "Easier box sizes",
        body: "Wherever you enter box sizes, in the rate calculators and the booking form, a **How to measure** link shows a box with length, breadth and height marked. **Common sizes** chips fill in a standard carton in one click, each box shows its size weight as you type, and a short note flags a number that looks mistyped. The booking form now takes sizes in inches too, calls the second side breadth, and lists count and weight first, the same as the calculators.",
        audiences: ["standard", "ba", "arena-ops", "arena-admin"],
        articles: ["international-rates", "domestic-rates", "chargeable-weight", "book-international"],
      },
      {
        kind: "improved",
        title: "You can see when rates arrive",
        body: "After **Get live rates**, the rate calculators move down to the results and show placeholders while carriers answer, so the prices appear where you are already looking. If you scroll away meanwhile, a message with a **View** button tells you they are ready. A search that finds no rates now says so, instead of showing nothing.",
        audiences: ["standard", "ba", "arena-ops", "arena-admin"],
        articles: ["international-rates"],
      },
      {
        kind: "improved",
        title: "Keyboard shortcuts in the rate calculators",
        body: "Use the arrow keys to move around the box rows like a spreadsheet, and Cmd + Enter (Ctrl + Enter on Windows) to get rates from any field. Press **?** or click the keyboard icon above your boxes for the full list. Enter on its own no longer searches, and scrolling over a box field no longer changes its number.",
        audiences: ["standard", "ba", "arena-ops", "arena-admin"],
        articles: ["international-rates", "domestic-rates"],
      },
      {
        kind: "improved",
        title: "Courier logos on domestic rates",
        body: "Domestic rate cards now show each courier's logo, as international ones do, so you can spot a courier at a glance.",
        audiences: ["standard", "ba", "arena-ops", "arena-admin"],
        articles: ["domestic-rates"],
      },
      {
        kind: "fixed",
        title: "Error marks clear as you fix them",
        body: "In the booking form and the rate calculators, a field marked in red now clears the moment you fill it in correctly, including ones you pick from a list or switch on, and the message under the form counts down what is left. In the calculators, a box row now outlines only the empty fields and names them.",
        audiences: ["standard", "ba", "arena-ops", "arena-admin"],
        articles: ["book-international", "international-rates"],
      },
      {
        kind: "improved",
        title: "A tidier sidebar",
        body: "The sidebar shows the Arena emblem clearly, and its icons now match their pages: a globe for international rates, a calculator for domestic rates, a receipt for invoices and a contacts book for the address book. Collapsing it to icons is smoother, with the icons staying put while the labels fade away.",
        audiences: ["standard", "ba", "arena-ops", "arena-admin"],
      },
    ],
  },
  {
    version: "2026.11.25",
    entries: [
      {
        kind: "improved",
        title: "Pages load without the wait",
        body: "Headings, labels, buttons and table headers now appear the moment you open a page, with only your own figures and rows filling in after. Each browser tab is now named after its page, so several open tabs are easy to tell apart.",
        audiences: ["standard", "ba", "arena-ops", "arena-admin"],
      },
      {
        kind: "improved",
        title: "Simpler client list",
        body: "The Business Associate filter is gone from your client list. It only ever showed your own business, so it did nothing.",
        audiences: ["ba"],
        articles: ["clients"],
      },
      {
        kind: "fixed",
        title: "Error and missing pages",
        body: "If a page fails to load, Try again now loads it afresh instead of showing the same error. A link to something that does not exist keeps you inside the app with a way back to your dashboard.",
        audiences: ["standard", "ba", "arena-ops", "arena-admin"],
      },
      {
        kind: "improved",
        title: "Cancelling and deleting manual invoices from the list",
        body: "The row menu now asks for the cancellation reason, and confirms a draft delete, in the same dialogs as the invoice page instead of browser pop-ups.",
        audiences: ["arena-admin"],
        articles: ["ops-manual-invoices"],
      },
    ],
  },
  {
    version: "2026.11.21",
    entries: [
      {
        kind: "new",
        title: "Help & Docs",
        body: "Guides for every part of Arena, searchable from anywhere with Ctrl K (⌘ K on a Mac). The ? button at the top of each page opens the guide for that screen, and a setup checklist shows what is left before your first booking.",
        audiences: ["standard", "ba", "arena-ops", "arena-admin"],
        articles: ["using-help", "first-shipment"],
      },
      {
        kind: "new",
        title: "Guides for Business Associates",
        body: "Step-by-step guides for working with clients: adding and importing them, their KYC documents, booking on their behalf, quoting at your own markup and choosing which shipment emails they receive.",
        audiences: ["ba"],
        articles: ["business-associate-guide", "book-for-client", "create-quote", "client-emails"],
      },
      {
        kind: "new",
        title: "Ops console guides",
        body: "A guide for every ops screen, plus runbooks for carrier auto-booking, door pickups, failed courier orders, carrier status sync and pay-on-arrival collections, and an integrations status table.",
        audiences: ["arena-ops"],
        articles: ["ops-start-here", "ops-carrier-auto-booking", "ops-integrations"],
      },
      {
        kind: "new",
        title: "Admin guides for money and configuration",
        body: "Wallets, invoices, manual invoices and corrections, billing customers, rate cards, environment switches, and a write-up of the July 2026 GST state code incident.",
        audiences: ["arena-admin"],
        articles: ["ops-wallets", "ops-manual-invoices", "ops-configuration", "ops-gst-incident"],
      },
    ],
  },
];
