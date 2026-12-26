import "server-only";

import { REWARDS_CONFIG } from "@/lib/rewards/config";
import {
  rewardsCouponsSwitchOn,
  rewardsRedemptionSwitchOn,
  rewardsSwitchOn,
  rewardsTiersSwitchOn,
  rewardsTopUpBonusSwitchOn,
} from "@/lib/rewards/switch";
import type { HelpBlock } from "../types";
import type { HelpArticle } from "../types";

/**
 * Reward points. Spec: rewardsSystem.md.
 *
 * The customer guide is listed only while the program is switched on in this
 * deployment (REWARDS_ENABLED), because customers see nothing of it until then
 * and a guide to a feature they cannot find reads as a bug. The admin guide is
 * always listed: staff need it before they turn the program on.
 *
 * Every number comes from REWARDS_CONFIG, the code defaults. Admins can publish
 * different numbers at /arena-dashboard/rewards/settings; the guide then still
 * prints the defaults, so it says "currently" and points at the Rewards tab,
 * which always shows the live figures.
 */

const c = REWARDS_CONFIG;
const r = c.redeem;

function rupees(n: number): string {
  return `₹${n.toLocaleString("en-IN")}`;
}

const customerRewards: HelpArticle = {
  slug: "rewards",
  title: "Reward points",
  summary: "Earn points on every shipment, worth ₹1 each, plus bonuses as you ship more.",
  category: "money",
  order: 3,
  audiences: ["standard", "ba"],
  keywords: ["rewards", "points", "loyalty", "cashback", "bonus", "milestone", "welcome bonus", "anniversary", "earn", "redeem", "use points", "discount", "coupon", "code", "offer", "promo"],
  updated: "2026.12.25",
  related: ["wallet", "identity-documents"],
  blocks: [
    {
      type: "p",
      text: "Every shipment you book earns reward points. One point is worth ₹1, and points belong to your organisation, not to one person. See them on [Wallet](app:/wallet) under **Rewards**.",
    },
    {
      type: "p",
      text: "Your points ready to use also sit at the top of every page, beside your wallet balance. Click them to see points on the way, your next milestone and any boosted offer. When points unlock, that number lights up briefly and a short note tells you how many.",
    },
    { type: "heading", text: "How you earn" },
    {
      type: "list",
      items: [
        rewardsTiersSwitchOn()
          ? "Points are a share of the **freight** on each booking. The share depends on your tier, below. GST, fuel and other surcharges do not earn points."
          : `Points are a share of the **freight** on each booking, currently ${c.interimEarnPct}%. GST, fuel and other surcharges do not earn points.`,
        `Accounts that pay at our hub instead of from the wallet earn ${Math.round(c.payAtHubMultiplier * 100)}% of that rate.`,
        "Each rate on the booking form shows **Earn about ₹X in points**, so you can see what a booking will earn before you choose.",
        `No single shipment earns more than ${rupees(c.maxPointsPerShipment)} in points.`,
        "Your booking confirmation, the confirmation email and the tax invoice say how many points the booking earns.",
      ],
    },
    ...tierBlocks(),
    { type: "heading", text: "When points unlock" },
    {
      type: "table",
      head: ["Your booking", "Points unlock"],
      rows: [
        ["Paid from the wallet", "When the shipment is delivered"],
        ["Paid at the hub", "When the shipment is delivered and fully paid"],
        ["Cancelled", "Never: a cancelled shipment earns nothing"],
      ],
    },
    {
      type: "p",
      text: rewardsTiersSwitchOn()
        ? "Until then they show as **Pending**, with the reason next to each shipment. Once unlocked, points stay usable for as long as your tier allows, shown below. We remind you before any expire."
        : `Until then they show as **Pending**, with the reason next to each shipment. Once unlocked, points stay usable for ${c.expiryMonths} months. We remind you before any expire.`,
    },
    { type: "heading", text: "Bonuses" },
    {
      type: "table",
      head: ["Bonus", "Points"],
      rows: [
        ["Your first delivered shipment", rupees(c.welcomeBonus)],
        ["Each yearly anniversary of your first delivery, if you shipped with us in the past year", rupees(c.anniversaryBonus)],
        ...c.milestones.map((m) => [`${m.threshold} shipments delivered`, rupees(m.points)]),
      ],
    },
    {
      type: "callout",
      tone: "info",
      title: "Welcome and anniversary bonuses need an ID number",
      text: "They are paid once per business or person, so we check your PAN, GSTIN or Aadhaar number before paying them. If you have not added one, the bonus waits until you do: add it with your documents under [Identity documents](help:identity-documents).",
    },
    ...topUpBlocks(),
    { type: "heading", text: "Boosted points offers" },
    {
      type: "p",
      text: "From time to time we run offers that multiply the points bookings earn, for example double points for a month. A live offer shows on your dashboard and on the **Rewards** tab, and the booking form shows the boosted points. Only one offer applies to a booking: the best one.",
    },
    ...usingPointsBlocks(),
    ...couponBlocks(),
    { type: "heading", text: "Updates about your points" },
    {
      type: "list",
      items: [
        "The bell tells you when points unlock, when you use them, when a bonus is paid, when your tier changes and before points expire. Each also arrives by email to your account's email address.",
        "Every Monday you get a short email with your balance, what is pending and anything expiring soon, if anything changed.",
        "If our team adds or removes points on your account, the history shows it with the reason.",
      ],
    },
  ],
};

/** Tiers have their own switch (REWARDS_TIERS_ENABLED); nothing is said about them until it is on. */
function tierBlocks(): HelpBlock[] {
  if (!rewardsTiersSwitchOn()) return [];
  return [
    { type: "heading", text: "Tiers" },
    {
      type: "p",
      text: "On the 1st of every month we look back over the last year and place your account in a tier. The higher the tier, the more each booking earns and the longer points last. The **Rewards** tab shows your tier, how close you are to the next one and what helps.",
    },
    {
      type: "table",
      head: ["Tier", "Earns, share of freight", "Points last"],
      rows: c.tiers.map((t) => [t.name, `${t.earnPct}%`, `${t.expiryMonths} months`]),
    },
    {
      type: "list",
      items: [
        "What moves you up: shipping more and more regularly, staying with us longer, few cancellations, and complete identity documents.",
        `Moving up happens at the next monthly review. Moving down only happens after ${c.score.downgradeGraceMonths} reviews in a row below your tier, and the **Rewards** tab warns you first.`,
        "A booking earns at the tier you are in when you book. Points keep the expiry they unlocked with.",
      ],
    },
  ];
}

/** The top-up bonus has its own switch (REWARDS_TOPUP_BONUS_ENABLED). */
function topUpBlocks(): HelpBlock[] {
  if (!rewardsTopUpBonusSwitchOn()) return [];
  const slabs = [...c.topUp.slabs].sort((a, b) => a.minAmount - b.minAmount);
  return [
    { type: "heading", text: "Bonus on wallet top-ups" },
    {
      type: "table",
      head: ["Top up at least", "Bonus points"],
      rows: slabs.map((s) => [rupees(s.minAmount), `${s.pct}% of the top-up`]),
    },
    {
      type: "list",
      items: [
        `Up to ${rupees(c.topUp.maxPerTopUp)} per top-up and ${rupees(c.topUp.maxPerMonth)} a month.`,
        "The bonus is pending until you have spent the amount you topped up on shipments, then it unlocks.",
      ],
    },
  ];
}

/** Coupons have their own switch (REWARDS_COUPONS_ENABLED); nothing is said about them until it is on. */
function couponBlocks(): HelpBlock[] {
  if (!rewardsCouponsSwitchOn()) return [];
  return [
    { type: "heading", text: "Coupons and offers" },
    {
      type: "p",
      text: "On the last step of a booking, the **Coupon** box takes a code you have been given. Offers made for your account show there as buttons you tap, and some offers are applied for you, which you can remove. Your current offers are also listed on [Wallet](app:/wallet) under **Rewards**.",
    },
    {
      type: "table",
      head: ["Kind of coupon", "What it does"],
      rows: [
        ["Percent off", "Takes a percentage off the booking, up to the amount the coupon names. Your total and what your wallet is charged go down."],
        ["Bonus points", "Adds points to what the booking earns. They unlock with the shipment, like the rest."],
      ],
    },
    {
      type: "list",
      items: [
        "One coupon per booking. If you type a code while an offer is applied for you, your code is used instead.",
        "A coupon comes off first, then any points you use. On some bookings this means fewer points can be used; the booking form shows the exact amounts.",
        "Some coupons only work on domestic or international bookings, to certain countries, above a minimum total, or on your first booking. The form says why if one does not fit.",
        "Your tax invoice shows a percent off coupon as its own **Discount** line, and GST is charged on the lower amount.",
        "If you cancel the booking, the coupon can be used again while it is still valid.",
        "Too many codes that do not work in an hour, and you will be asked to wait before trying again.",
      ],
    },
  ];
}

/**
 * Spending points has its own switch (REWARDS_REDEMPTION_ENABLED), so the guide
 * says "coming soon" until it is on, and how it works once it is.
 */
function usingPointsBlocks(): HelpBlock[] {
  if (!rewardsRedemptionSwitchOn()) {
    return [
      {
        type: "callout",
        tone: "tip",
        title: "Using your points",
        text: "Spending points on a booking is coming soon. Until then your balance keeps growing, and nothing expires sooner because of the wait.",
      },
    ];
  }
  return [
    { type: "heading", text: "Using your points" },
    {
      type: "p",
      text: "On the last step of a booking, turn on **Use reward points**. The most this booking allows is applied, and you can lower it. The total, and what your wallet is charged, go down by the points you use. Anyone in your organisation who can book can use the points, and the history shows who did.",
    },
    {
      type: "table",
      head: ["", "Within India", "International"],
      rows: [
        ["Smallest booking you can use points on", rupees(r.domestic.minTotal), rupees(r.international.minTotal)],
        ["Most of a booking points can pay", `${r.domestic.capPct}%`, `${r.international.capPct}%`],
      ],
    },
    {
      type: "list",
      items: [
        `You can start using points once your balance reaches ${rupees(r.minPoints)}. After that, use any amount up to the booking's limit.`,
        "On some bookings, small ones especially, the most you can use is lower than the percentage above. The booking form shows the exact amount and says why.",
        "Points you do not use stay in your balance. The ones closest to expiring are used first.",
        "If you pay at our hub, the amount we collect is the total after your points.",
        "Your tax invoice shows the points as a **Discount (reward points)** line, and GST is charged on the lower amount.",
        "You still earn points on the booking, on the amount you actually paid.",
        `If you cancel the booking, the points come back to your balance, usable for at least ${r.refundMinValidityDays} more days.`,
      ],
    },
  ];
}

const adminRewards: HelpArticle = {
  slug: "ops-rewards",
  title: "Reward points (admin)",
  summary: "Switching the program on, what it pays, the settings editor, campaigns, coupons and an account's points.",
  category: "operations",
  order: 9.5,
  audiences: ["arena-admin"],
  keywords: ["rewards", "points", "loyalty", "liability", "welcome bonus", "milestone", "REWARDS_ENABLED", "coupon", "offer", "promo code", "tier", "score", "campaign", "double points", "simulator", "top-up bonus", "pin tier", "adjust points"],
  routes: [
    { scope: "arena", path: "/rewards" },
    { scope: "arena", path: "/rewards/settings" },
    { scope: "arena", path: "/rewards/campaigns" },
    { scope: "arena", path: "/rewards/campaigns/new" },
    { scope: "arena", path: "/rewards/campaigns/[id]" },
    { scope: "arena", path: "/rewards/campaigns/[id]/edit" },
    { scope: "arena", path: "/rewards/coupons" },
    { scope: "arena", path: "/rewards/coupons/new" },
    { scope: "arena", path: "/rewards/coupons/[id]" },
    { scope: "arena", path: "/rewards/coupons/[id]/edit" },
  ],
  updated: "2026.12.25",
  related: ["ops-wallets", "ops-configuration"],
  blocks: [
    {
      type: "p",
      text: "Customers earn points on platform bookings, one point to ₹1, spend them at checkout, use coupons, climb tiers and get a bonus on top-ups, each once switched on. Everything is under **Rewards** in the sidebar: Overview, Settings, Campaigns and Coupons. The full plan is `rewardsSystem.md` in the repository.",
    },
    { type: "heading", text: "Switching it on" },
    {
      type: "table",
      head: ["Setting", "What it does"],
      rows: [
        ["`REWARDS_ENABLED=true`", "Turns the program on. Off means no points written and no rewards screens."],
        ["`REWARDS_PROGRAM_START`", "Launch date, for example `2027-01-01`. Required: the program stays off without it. Milestones an account had already passed on this date are not paid."],
        ["`REWARDS_EXCLUDED_ORG_IDS`", "Comma-separated account ids that never earn, for test accounts. Arena's own account is always excluded."],
        ["`REWARDS_IDENTITY_HMAC_SECRET`", "At least 16 characters. Needed to pay welcome and anniversary bonuses; without it they wait."],
        ["`REWARDS_REDEMPTION_ENABLED=true`", "Lets customers spend points at checkout. Needs `REWARDS_ENABLED` too. Kept separate because it changes the money on tax invoices: switch it on only after the CA has signed off on points as a discount that lowers taxable value."],
        ["`REWARDS_COUPONS_ENABLED=true`", "Lets customers use coupons at checkout. Needs `REWARDS_ENABLED` too. Percent off coupons are a discount on the tax invoice, so this waits on the same CA sign-off. You can create coupons while it is off."],
        ["`REWARDS_TIERS_ENABLED=true`", "Turns on the monthly score and tiers. Off means everyone earns the rate without tiers, and the monthly run does nothing."],
        ["`REWARDS_TOPUP_BONUS_ENABLED=true`", "Pays bonus points on wallet top-ups, pending until the amount is spent on shipments."],
      ],
    },
    {
      type: "callout",
      tone: "warning",
      title: "Database first",
      text: "The new tables must be pushed to the database before this code goes live, or every booking fails. Then set the variables and redeploy.",
    },
    { type: "heading", text: "What it pays" },
    {
      type: "list",
      items: [
        `${c.interimEarnPct}% of the pre-tax freight and door pickup on every booking, the same freight lines the tax invoice prints. Pay at hub accounts earn ${Math.round(c.payAtHubMultiplier * 100)}% of that. Capped at ${c.maxEarnPct}% and ${rupees(c.maxPointsPerShipment)} a shipment.`,
        "Points are pending until delivery, or delivery and full payment for pay at hub. Cancelling or writing off the balance voids them; undoing either brings them back. Points never come back off a customer once unlocked.",
        `Welcome ${rupees(c.welcomeBonus)} on an account's first delivered booking after launch, which existing customers get too. Anniversary ${rupees(c.anniversaryBonus)}. Milestones at ${c.milestones.map((m) => m.threshold).join(", ")} deliveries.`,
        "Welcome and anniversary bonuses are paid once per PAN or Aadhaar across all accounts, so opening a second account does not pay twice. Only a one-way hash of the number is stored for this.",
        `Points expire ${c.expiryMonths} months after they unlock.`,
      ],
    },
    { type: "heading", text: "Spending points" },
    {
      type: "list",
      items: [
        `Points can pay at most ${r.domestic.capPct}% of a domestic booking of ${rupees(r.domestic.minTotal)} or more, and ${r.international.capPct}% of an international one of ${rupees(r.international.minTotal)} or more. The balance must reach ${r.minPoints} before any can be used; after that any amount up to the limit, so small bookings can still use the few rupees the margin guard allows.`,
        `Margin guard: points and coupons together on one booking may give away at most ${Math.round(r.maxDiscountShareOfMarkup * 100)}% of the markup earned on it. At a 23% markup that is about 9% of the price, so the guard, not the percentage cap, usually sets the limit. An account with no markup cannot use points.`,
        "Every limit and the balance are checked again inside the booking transaction. If anything changed, the booking is refused and nothing is charged; two bookings cannot spend the same points.",
        "The wallet is charged the total after points. For pay at hub accounts, the amount to collect is the total after points, and the collections queue and booking page already show that figure.",
        "The tax invoice prints a negative **Discount (reward points)** line at the same GST rate, so taxable value and GST fall with it, and the invoice total matches what was paid. Points earned on the booking are worked out on that lower amount.",
        `Cancelling the booking returns the points to the batches they came from, each usable for at least ${r.refundMinValidityDays} more days. A write-off does not return them. Undoing a cancellation does not take refunded points again; it is reported to Sentry, and any correction is by hand.`,
      ],
    },
    { type: "heading", text: "Coupons" },
    {
      type: "p",
      text: "Create and manage them under [Coupons](app:/rewards/coupons). Creating or editing a coupon, switching one on, and changing its account list each ask you to confirm it is you again, because a coupon gives money away. Pausing does not. Every change is recorded with who made it.",
    },
    {
      type: "table",
      head: ["Choice", "Options"],
      rows: [
        ["How customers get it", "**Public code** anyone eligible can type; **for chosen accounts**, shown to them as a one-tap offer, code optional; **auto-applied**, no code, applied for every eligible account and removable. When several auto offers fit, the one worth the most is applied."],
        ["What it gives", `**Percent off** (1 to ${c.coupons.maxPercentOff}%, with a rupee maximum per booking), or **bonus points**: a multiplier on the earn rate (rate capped at ${c.campaignMaxPct}%), flat points (up to ${rupees(c.coupons.maxBonusFlatPoints)}), or both.`],
        ["Rules", "Standard or BA accounts, international or domestic, destination countries, minimum booking total, accounts with no delivery yet, first booking only, start and end dates (IST), total uses and uses per account. All must hold."],
      ],
    },
    {
      type: "list",
      items: [
        `A percent off coupon counts against the same margin guard as points: together they never give away more than ${Math.round(r.maxDiscountShareOfMarkup * 100)}% of the markup. Points are trimmed first, so the customer keeps the coupon. Bonus points coupons cost nothing at booking and are not counted.`,
        "The coupon and its limits are checked again inside the booking transaction, and the use count is taken with a lock, so a coupon can never be used more times than allowed. If anything changed the booking is refused and nothing is charged.",
        "Cancelling a booking gives the use back. The tax invoice prints the coupon as its own discount line, before the points line.",
        "Once any booking has used a coupon, its code, kind and what it gives are locked. Change the rules, dates and limits freely, or make a new coupon.",
        `A customer who types ${c.coupons.wrongCodesPerHour} codes that do not exist in an hour is made to wait, so codes cannot be guessed.`,
      ],
    },
    { type: "heading", text: "Overview" },
    {
      type: "p",
      text: "[Rewards](app:/rewards) shows outstanding points as the liability they are, what is pending and expiring, points issued, used and expired by month, what points and coupons cost against the markup earned, and how many accounts sit in each tier.",
    },
    { type: "heading", text: "Settings" },
    {
      type: "list",
      items: [
        "[Settings](app:/rewards/settings) holds every number: earn rates and ceilings, tiers, score weights and targets, the limits on using points, bonuses, milestones and top-up slabs. Each field shows its allowed range; the same check runs on the server.",
        "**Simulator** replays the last months of real bookings under the live and the draft numbers, and shows the points each would have issued and their cost against markup. It leaves out bonuses and campaigns.",
        "**Review and publish** lists every change, takes a note, and asks you to confirm it is you. It is refused if someone else published since you opened the page. Every server uses the new version within a minute, and every ledger line records the version it used.",
        "This guide prints the numbers written in code. After a publish, the Settings page and the customer's Rewards tab show the live ones.",
      ],
    },
    { type: "heading", text: "Tiers and the monthly score" },
    {
      type: "list",
      items: [
        "At 08:00 IST on the 1st, every account is scored out of 1000 on the previous 12 months: net spend, delivered shipments, time since first delivery, months with a booking in the last 6, cancellation rate and KYC, minus a penalty for bookings put on hold.",
        `An account moves up at once and moves down only after ${c.score.downgradeGraceMonths} runs in a row below its tier. The customer sees the tier, progress and hints, never the score or weights.`,
        "A booking earns at its tier's rate; points unlocked take that tier's expiry.",
      ],
    },
    { type: "heading", text: "Campaigns" },
    {
      type: "list",
      items: [
        "[Campaigns](app:/rewards/campaigns) multiply the earn rate for a set of IST days, at most 120. Limit them to standard or BA accounts, wallet payers, chosen tiers, and a number of boosted bookings per account.",
        `When two run at once, the higher multiplier wins; they never stack. A bonus points coupon multiplies on top, but the rate is capped at ${c.campaignMaxPct}%.`,
        "A campaign shows on the customer's dashboard and Rewards tab, with your banner text if you set one, and the booking form shows the boosted points.",
        "Creating, editing and switching on ask you to confirm it is you. Pausing does not, so a campaign can be stopped at once.",
        "The per-account limit is counted when a booking is made, so two bookings at the same moment can both pass it.",
      ],
    },
    { type: "heading", text: "Top-up bonus" },
    {
      type: "list",
      items: [
        "Paid on Razorpay top-ups, and on a manual wallet credit when you tick **This is a customer payment**. Not on any other credit.",
        "Pending until the account has spent the top-up amount on shipments. The monthly limit counts every account with the same PAN or Aadhaar.",
        "Removing money from a wallet by hand voids that account's pending top-up bonuses.",
      ],
    },
    { type: "heading", text: "Seeing an account's points" },
    {
      type: "p",
      text: "Open the account under [Accounts](app:/accounts). The **Rewards** card shows available, pending, lifetime earned and expired points, the welcome bonus state, the tier and any pin, the latest score with each factor, and the latest ledger lines. Only admins see it: outstanding points are a liability on the books.",
    },
    {
      type: "list",
      items: [
        "**Adjust points** adds or removes points with a reason the customer sees in their notification and history. Added points are usable at once.",
        "**Pin a tier** holds an account in a tier until a date, whatever its score, for example for a key account during a slow quarter. **Release pin** ends it.",
        "Each asks you to confirm it is you and is written to the rewards audit log.",
      ],
    },
    {
      type: "p",
      text: "A daily job at 03:15 expires old points, catches up any booking whose points did not move with its status, pays held welcome bonuses once an ID number arrives, pays anniversaries, unlocks top-up bonuses, reminds customers of points expiring soon, and checks every balance against the ledger. A mismatch is reported to Sentry and never corrected on its own. A weekly summary email goes out on Mondays at 09:00 IST to accounts with activity.",
    },
  ],
};

export const rewardsArticles: HelpArticle[] = [
  ...(rewardsSwitchOn() ? [customerRewards] : []),
  adminRewards,
];
