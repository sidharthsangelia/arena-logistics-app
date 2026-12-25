# Arena Rewards System (v2)

This document is the single source of truth for the Arena loyalty program: reward points, loyalty tiers, coupons, bonuses, and how they touch bookings, wallets, payment collection, and GST invoices. Read it before changing any reward logic.

- Status: v2, revamped 2026.12.22. Replaces the July 2026 v1. **All six phases built 2026.12.25**, each off until switched on; see sections 23 to 26 for what was built and where it differs from this spec.
- Product copy in this program never uses em dashes. Keep it that way in every user facing string, email, and help article.
- Open items that block a phase are listed in section 21. Everything else in here is decided.

---

## 0. Decision log (v2)

These were decided on 2026.12.22 and override anything in v1.

| # | Topic | Decision |
|---|---|---|
| D1 | GST treatment | Points and coupons are a **discount printed on the tax invoice**. They lower the taxable value, so GST is charged on the lower amount. Needs CA sign-off before phase 1 ships (section 21). |
| D2 | Earn model | **Tiers driven by a loyalty score.** The v1 falling curve (2% to 0.8%) is dropped because it paid loyal customers the least. No rate boost for new orgs; they get the one-time welcome bonus only. |
| D3 | Score inputs | Spend and volume, relationship (tenure and regularity), quality signals (cancellations, KYC, failed bookings). Payment behaviour is **not** a score input. Weights and tier cut-offs are decided later with management and are admin settings. |
| D4 | Score visibility | Customers see their tier, progress to the next tier, and plain hints. Never the raw score or the weights. |
| D5 | Score cadence | Recomputed monthly. Upgrades apply at once. A downgrade only applies after the score stays below the tier for 3 monthly runs in a row. |
| D6 | BA orgs | **Same ladder and same rates as standard orgs.** No separate BA rate. |
| D7 | Tier perks | Earn rate plus **longer point expiry** per tier. No other perks in v2. |
| D8 | Payment mode | New orgs stay **prepaid by default** (`Org.skipPayment = false`, as today). Pay-at-hub stays an ops-granted exception. The v1 "graduate to prepaid" funnel and conversion bonus are dropped. |
| D9 | Prepaid multiplier | Kept. Pay-at-hub shipments earn the tier rate times `payAtHubMultiplier` (default 0.8). |
| D10 | Redemption floor | **Per mode.** International and domestic each have their own minimum shipment value and cap percent. |
| D11 | Vesting | Prepaid: unlock at delivery. Pay-at-hub: unlock when **delivered AND fully paid**. A write-off voids the points. |
| D12 | Who redeems | Any org member who can book may redeem. Org admins are notified and see it in the ledger. |
| D13 | Coupons v1 | Types: **percent off with a rupee maximum**, and **bonus points**. Distribution: **public codes**, **org-specific codes**, **auto-applied offers**. No bulk unique codes in v2. |
| D14 | Stacking | One coupon per shipment. Coupon first, then points, then points are earned on what was actually paid. |
| D15 | Margin guard | Total discount (coupon plus points) on a shipment can use at most `maxDiscountShareOfMarkup` of the markup earned on it. |
| D16 | Extras | Keep milestones and the anniversary bonus. Add a **wallet top-up bonus**. Show **"Earn ₹X"** on rate cards. No referral program in v2. |
| D17 | Manual invoices | Off-platform manual invoices **neither earn points nor count toward the score**. Rewards are for bookings made on the platform. |
| D18 | Admin protection | Arena org admin (`requireArenaAdmin()`) **plus Clerk re-verification** for sensitive actions. The v1 shared env PIN is dropped. |
| D19 | Build order | Points core first, then redemption, coupons, score and tiers, admin panel, extras (section 22). |

---

## 1. The promise (what the customer sees)

One point equals one rupee. If an org has 150 points, that is 150 rupees off a future shipment.

The customer sees four things and nothing more: their rupee balance, what is pending and why, their tier and how to reach the next one, and any coupon or offer they can use right now. The score, weights, multipliers, and ceilings stay behind the scenes.

Principles:

1. Every eligible shipment earns something. There is no minimum shipment value to earn.
2. Points are shown in rupees, never in abstract units.
3. The more a customer ships with us, and the cleaner they ship, the more they earn. Loyalty is never punished.
4. Discounts never eat the whole margin on a shipment (section 10).
5. Points are earned on freight actually paid, never on GST, fuel, COD amounts, or discounts.

---

## 2. Glossary

| Term | Meaning |
|---|---|
| Reward base | The freight a shipment's points are calculated on (section 4). |
| Loyalty score | A number from 0 to 1000 computed monthly per org from weighted factors (section 5). |
| Tier | A band of the loyalty score. Each tier has an earn rate and an expiry length. |
| Batch | One positive ledger entry (an earn, a bonus) with its own expiry date. Redemption consumes batches oldest expiry first. |
| Gross total | `quotedTotal`, the tax-inclusive price before any discount. |
| Net payable | Gross total minus coupon discount minus points redeemed. What the wallet is debited, or what ops collect at the hub. |
| Markup earned | The part of the pre-tax price that is Arena's markup on the vendor cost (section 10). |

---

## 3. Accounts and who earns

- The platform has one `Org` model with `isBusinessAssociate`. Rewards treat standard and BA orgs the same (D6). The only thing that differs is the margin guard, which naturally allows smaller discounts on BA shipments because their markup is lower.
- Points belong to the org, never to a member and never to a BA's client. When a BA books for a client, the BA org earns.
- Any member who can book may apply points and coupons (D12). Every redemption raises an in-app notification to the org's admins and shows in the ledger with the member's name.
- Arena's own org and test orgs are excluded by a config list of org ids.

---

## 4. Eligible spend and the reward base

### 4.1 What earns

| Source | Earns points | Counts toward score |
|---|---|---|
| International booking on the platform | Yes | Yes |
| Domestic booking on the platform | Yes | Yes |
| First-mile pickup charge on a booking | Yes (part of the base) | Yes |
| Manual (off-platform) invoice | No | No (D17) |
| Wallet top-up | No (top-up bonus is separate, section 12.4) | No |

### 4.2 The base

```
grossFreight   = markedUpFreight + firstMileCharge      // pre-tax, after markup
excluded       = fuel, GST, other surcharges, COD collectable amount
discountShare  = (couponDiscount + pointsRedeemed) / grossTotal
rewardBase     = grossFreight * (1 - discountShare)
```

Points are earned on what was actually paid. A shipment fully covered by discounts would earn nothing, though the caps in sections 8 and 10 make that impossible in practice.

`markedUpFreight` uses the marked-up freight line, because markup is applied as a uniform scale across every line (`lib/pricing/markup.ts`). `firstMileCharge` is included only when the customer opted into door pickup (`Shipment.pickupIncluded`).

### 4.3 Isolating freight across vendors

Charge lines differ by vendor. A charge classifier maps every snapshot line to `FREIGHT`, `FUEL`, `TAX`, `COD`, or `OTHER`. v1 only covered Shipmozo and sKart. v2 must cover every vendor that can be booked today:

- International: Shipmozo, sKart, Aramex (each contract), ShipGlobal.
- Domestic: Shipmozo domestic, SpeedoPost, Delipack (Delhivery LTL), Shadowfax via the courier groups.

Rules:

- The classifier reuses the canonical charge names in `lib/invoices/tax/chargeNames.ts` where a line is already normalised, and falls back to keyword rules (`RewardChargeRule`, admin editable) for raw vendor text.
- When a line cannot be classified confidently, the fallback is pre-tax total minus every recognised non-freight line, plus a Sentry breadcrumb.
- `rewardBaseAmount` is written onto the `Shipment` at booking and never recomputed, the same way `markupPercentApplied` and `chargesSnapshot` are frozen.

---

## 5. Loyalty score and tiers

The score works like a game's difficulty rating: several factors, each normalised to 0..1, are weighted and summed into one number. The engine supports the factors below. **Which ones are switched on, their weights, and the tier cut-offs are decided with management (section 21) and are all admin settings.** The defaults here are placeholders so the engine and simulator can run.

### 5.1 Factors

Every factor looks at a trailing 12-month window of **delivered, platform-booked** shipments, in IST.

| Group | Factor | Normalisation (placeholder) | Weight (placeholder) |
|---|---|---|---|
| Spend and volume | Net spend (sum of net payable) | `min(spend / spendTarget, 1)`, spendTarget 5,00,000 | 35% |
| Spend and volume | Delivered shipment count | `min(count / countTarget, 1)`, countTarget 120 | 25% |
| Relationship | Tenure | `min(monthsSinceFirstDelivery / 24, 1)` | 10% |
| Relationship | Regularity | months with at least one booking in the last 6, divided by 6 | 15% |
| Quality | Cancellation rate | `1 - min(cancelRate / 0.25, 1)` | 10% |
| Quality | KYC complete | 1 if KYC is approved or waived, else 0 | 5% |
| Quality | Failed or held bookings | penalty: minus `failedPenaltyPerBooking` points per carrier-failed or ops-held booking, capped | penalty |

```
raw   = sum( weight_i * factor_i ) * 1000      // 0..1000
score = max( 0, raw - penalties )
```

Payment behaviour is deliberately not a factor (D3). Prepaid versus pay-at-hub is handled by the earn multiplier instead (section 6).

### 5.2 Tiers

Four tiers. Names, cut-offs, rates, and expiry are placeholders until management signs off.

| Tier | Score from | Earn rate | Point expiry |
|---|---|---|---|
| Blue | 0 | 1.0% | 12 months |
| Silver | 250 | 1.5% | 12 months |
| Gold | 500 | 2.0% | 18 months |
| Platinum | 750 | 2.5% | 24 months |

- New orgs start in the lowest tier. There is no new-customer rate boost (D2). They get the welcome bonus (section 12.1).
- BA orgs use the same table (D6).
- Expiry length is taken from the tier the org is in **when a batch vests**, and is frozen on that batch. A later downgrade never shortens points already earned.

### 5.3 Recompute cadence

- A monthly job (1st of each month, IST) recomputes every active org's score and writes a `LoyaltyScoreSnapshot` row with every factor value, weight, and config version used. This is the audit trail for "why am I Silver".
- Upgrade: applied immediately when the monthly score crosses a higher cut-off.
- Downgrade: applied only if the score is below the current tier's cut-off for 3 consecutive monthly runs (`downgradeGraceMonths`, default 3).
- Admins can pin an org to a tier with a reason and an expiry date (goodwill, enterprise deals). Pins are audited.
- The tier used to earn on a shipment is the tier **at booking time**, snapshotted on the earn transaction.

### 5.4 What the customer sees (D4)

- Their tier name and its benefits (earn rate in plain words, expiry length).
- A progress bar to the next tier, driven by the score but shown without numbers ("You are about two thirds of the way to Gold").
- Up to three hints picked from the factors with the most headroom, in plain language. For example "Book every month to move up faster", "Fewer cancellations help your tier", "Complete your KYC to unlock progress".
- A warning when a downgrade is pending ("Ship once more before 1 March to keep Gold").
- Never the raw score, the factor values, or the weights.

---

## 6. The earn formula

```
tierRate       = rate of the org's tier at booking
paymentFactor  = 1.0 if prepaid, payAtHubMultiplier (0.8) if the shipment is pay-at-hub
everydayRate   = min( tierRate * paymentFactor, maxEarnPct )                     // 3%
boost          = campaign multiplier and/or bonus-points coupon multiplier (if any)
effectiveRate  = boost ? min( everydayRate * boost, campaignMaxPct ) : everydayRate // 6%

computed       = round( rewardBase * effectiveRate / 100 ) + flatCouponBonus
pointsEarned   = min( computed, maxPointsPerShipment )                            // 5,000
```

- `maxEarnPct` (3%) is the everyday ceiling. Campaigns and bonus-points coupons are the only things that may exceed it, up to `campaignMaxPct` (6%).
- When a campaign and a bonus-points coupon both apply, the multipliers multiply, then the result is clamped to `campaignMaxPct`.
- `flatCouponBonus` is a fixed "+N points" from a bonus-points coupon (section 9). It is inside `maxPointsPerShipment`.
- Points are whole numbers.
- Snapshotted on the earn transaction: `tierAtEarn`, `earnRatePctApplied`, `paymentFactorApplied`, `rewardBaseApplied`, `campaignId`, `couponId`, `configVersionUsed`.

### 6.1 Worked examples (placeholder tiers)

Shipment, gross freight 10,000 plus first-mile 800, no discount, so reward base 10,800.

- Blue, prepaid: 1.0%, earns 108.
- Gold, prepaid: 2.0%, earns 216.
- Gold, pay-at-hub: 2.0 x 0.8 = 1.6%, earns 173.
- Platinum, prepaid, Diwali 2x campaign: 2.5 x 2 = 5.0% (under 6%), earns 540.
- Gold, prepaid, 10% coupon and 500 points redeemed on a 14,000 gross total: discountShare = (1,400 + 500) / 14,000 = 13.57%, base = 10,800 x 0.8643 = 9,334, earns 187.
- Platinum, prepaid, freight 6,00,000: computed 15,000, capped to 5,000.

---

## 7. Vesting and lifecycle

```
Booked                              -> EARN created PENDING
Prepaid shipment delivered          -> EARN becomes AVAILABLE, expiresAt = vestedAt + tier expiry
Pay-at-hub delivered, fully paid    -> EARN becomes AVAILABLE (whichever of the two happens last)
Pay-at-hub collection written off   -> EARN becomes VOIDED
Cancelled before vesting            -> EARN becomes VOIDED, redeemed points and coupon use returned
Delivered, then returned or refunded -> points kept, no clawback
```

- "Fully paid" means `Shipment.paymentCollectionStatus` reaches the fully-collected state in `lib/wallet/collections.ts`. A part payment does not vest anything.
- A write-off (`WRITTEN_OFF`) voids pending points for that shipment. If the write-off is later reversed and the money is collected, the points are restored as a new pending entry and vest normally.
- Pending points are always shown with a reason: "173 points, unlock when this shipment is delivered and paid", not just "Pending".
- Expiry is per batch, taken from the tier at vesting (section 5.2).
- Bonus points (welcome, milestone, anniversary) are AVAILABLE straight away and use the org's current tier expiry.
- Expiry never drives a balance negative: only unspent AVAILABLE batches expire.

---

## 8. Redemption

### 8.1 Rules per mode (D10)

| Knob | International default | Domestic default |
|---|---|---|
| Minimum gross total to redeem | 2,000 | 300 |
| Maximum share of the shipment payable by points | 20% | 20% |
| Minimum points per redemption | 50 | 50 |

```
afterCoupon     = grossTotal - couponDiscount
pointsCap       = floor( capPct[mode] * afterCoupon )
marginRoom      = section 10 guard, minus couponDiscount
maxRedeemable   = min( availablePoints, pointsCap, marginRoom )   // only if grossTotal >= minTotal[mode]
```

### 8.2 Validate at confirm, never trust the review step

Applying points on the review step is only an intent. At the final confirm, inside the booking transaction, the server recomputes the gross total from the current shipment, re-checks the mode floor, the cap, the margin guard, coupon validity, and the available balance, then deducts with an atomic balance check (the same race-safe pattern as the wallet debit). Two concurrent bookings cannot spend the same points: the first commit wins and the second fails the check and returns a clear message. If the total changed, `pointsEarned` is recomputed too.

### 8.3 Money side

- Prepaid: the wallet is debited the net payable, not the gross total.
- Pay-at-hub: the amount ops collect becomes the net payable. This uses the existing collections flow; the expected amount on the shipment is net payable. No new `payableAtHubAmount` field.

### 8.4 FIFO and allocations

A redemption consumes AVAILABLE batches with the soonest `expiresAt` first. Each consumption is written to `RewardRedemptionAllocation (redeemTxnId, batchTxnId, points)`, so the system always knows which batches a redemption used.

### 8.5 Refund on cancel

When a shipment with redeemed points is cancelled, each allocation is given back to its original batch. If that batch has expired or will expire within 30 days, its expiry is extended to 30 days from the refund (`refundMinValidityDays`). The customer never loses points because a shipment was cancelled.

---

## 9. Coupons

### 9.1 Types (D13)

| Type | Effect | Example |
|---|---|---|
| `PERCENT_OFF` | Percent off the pre-tax price, with a rupee maximum. Lowers taxable value. | 10% off, up to 500 rupees |
| `BONUS_POINTS` | Either a multiplier on the earn rate or a flat "+N points" on this shipment. Costs nothing at booking. Points vest with the shipment. | 2x points, or +300 points |

Flat rupee off and free pickup are left out of v2. The model keeps a `type` enum so they can be added later without migrating data.

### 9.2 Distribution (D13)

| Kind | How the customer gets it |
|---|---|
| Public code | Types a shared code such as `DIWALI10` on the review step. |
| Org-specific code | An admin assigns a coupon to one or more orgs. It appears in their Rewards tab under "Your offers" and as a one-tap chip on the review step, so they don't have to type it. |
| Auto-applied offer | No code. If an org is eligible, the review step shows the offer already applied, with an option to remove it. Example: first domestic booking 10% off. When several are eligible, the one that saves the most money is applied. |

### 9.3 Eligibility rules (all optional, all combined with AND)

- Valid from and to (IST).
- Audience: all orgs, standard only, BA only, specific org ids, specific tiers, new orgs (no delivered shipment yet).
- Mode: international, domestic, or both.
- Destination country list (international) or zone (domestic).
- Minimum gross total.
- First booking only (no delivered or in-flight shipment).
- Usage limits: total redemptions across all orgs, and per-org redemptions.

### 9.4 Integrity

- Coupon validity is re-checked at confirm, inside the booking transaction, like points.
- The total-use limit is enforced with an atomic counter on `Coupon.redemptionCount` (conditional update `where redemptionCount < maxRedemptions`). The per-org limit is enforced by counting the org's non-cancelled `CouponRedemption` rows in the same transaction.
- `CouponRedemption` is unique on `(couponId, shipmentId)`.
- On cancel, the redemption is marked `RELEASED`, the counters go back down, and the customer can use the coupon again if it is still valid.
- Codes are case-insensitive, stored uppercase, A to Z and 0 to 9 only, 4 to 20 characters.
- Wrong-code attempts are rate limited per org (10 per hour) to stop guessing codes.

---

## 10. Stacking order and the margin guard

### 10.1 Order (D14)

```
1. grossTotal                         from the current shipment
2. couponDiscount   = coupon rule     (one coupon per shipment)
3. pointsRedeemed   = section 8 cap on (grossTotal - couponDiscount)
4. margin guard     trims 3, then 2, if together they exceed the guard
5. netPayable       = grossTotal - couponDiscount - pointsRedeemed
6. pointsEarned     = section 6, on the reward base reduced by the discount share
```

### 10.2 Margin guard (D15)

```
preTaxPrice      = pre-tax price from chargesSnapshot (after markup)
vendorCost       = preTaxPrice / (1 + markupPercentApplied / 100)
markupEarned     = preTaxPrice - vendorCost
maxDiscount      = floor( maxDiscountShareOfMarkup * markupEarned )        // default 0.5
couponDiscount + pointsRedeemed (pre-tax value) <= maxDiscount
```

- Default `maxDiscountShareOfMarkup = 0.5`: at most half of what Arena earns on a shipment can be given away. With 23% standard markup that is about 9% of the pre-tax price; with 13% BA markup about 6%.
- Points are trimmed first, then the coupon, so the customer keeps the coupon they chose.
- When anything is trimmed, the review step says so plainly: "We applied 412 of your points on this shipment. The rest stay in your balance."
- Bonus-points coupons are not counted against the guard at booking, because they cost nothing until redeemed later, when the guard applies again.

---

## 11. GST and invoices (D1)

Today `ShipmentInvoice.total` always equals the amount debited from the wallet, prices are tax-inclusive, and taxable value is worked out backwards from the total (`lib/invoices/tax/money.ts`). v2 changes that invariant:

- The invoice shows the gross line items, then a **Discount** line for the coupon and a **Discount (reward points)** line for points, then the taxable value, then GST on the taxable value.
- New invariant: `ShipmentInvoice.total == netPayable`. For prepaid that is still the wallet debit. For pay-at-hub it is the expected collection.
- Discounts reduce taxable value pro rata across taxable lines. Lines already zero-rated (export) stay zero-rated and the discount still reduces their value.
- Coupon and points discounts are known before supply and printed on the invoice, which is why they can lower the taxable value. This is the reading that needs CA sign-off (section 21).
- Points **earned** are shown as an informational line below the totals ("You earn 187 points on this shipment, unlocking on delivery"). They are not money on the invoice.
- Cancelling a shipment that already has an issued invoice keeps using the existing credit note path (`TaxDocType.CREDIT_NOTE`), for the net amount.
- Manual invoices are untouched (D17).

---

## 12. Bonuses and campaigns

### 12.1 Welcome bonus

100 points (config) when an org's first shipment is delivered (and paid, for pay-at-hub). AVAILABLE at once. Once per org and once per identity (section 13). No rate boost on top (D2).

### 12.2 Milestones

| Delivered shipments (lifetime) | Bonus |
|---|---|
| 10 | 200 |
| 25 | 400 |
| 50 | 750 |
| 100 | 1,500 |
| 250 | 4,000 |

- Counted on delivered, platform-booked shipments, the same basis as the progress bar, so the bar and the award never disagree.
- Awarded once per org (`RewardMilestoneAward` unique on `orgId, milestoneId`).

### 12.3 Anniversary bonus

300 points (config) on the yearly anniversary of the org's **first delivered shipment**, if the org had at least one delivered shipment in the past 12 months. Idempotent per org per year, deduped by identity. Using first delivery rather than signup stops orgs that never shipped from collecting it.

### 12.4 Wallet top-up bonus (D16)

Replaces v1's prepaid conversion bonus.

| Knob | Default |
|---|---|
| Slabs | top up 10,000 or more: 1%; 25,000 or more: 1.5%; 50,000 or more: 2% |
| Maximum bonus per top-up | 1,500 points |
| Maximum bonus per org per calendar month | 3,000 points |

- Applies to Razorpay top-ups and to admin manual credits flagged as a customer payment (NEFT, cheque). Not to admin corrections.
- The bonus is created **PENDING** and unlocks once the org has spent at least the topped-up amount on shipments booked after the top-up. This stops "top up, take the bonus, ask for the money back".
- If an admin debits or refunds the top-up, the pending bonus is voided.
- Given as points, never as wallet cash, so it stays out of the wallet balance and is accounted as a discount when used.

### 12.5 Campaigns

Time-boxed earn multipliers with a banner, as in v1:

- Name, audience (all, standard, BA, prepaid only, tier list), multiplier, start and end, per-org shipment cap (`maxShipmentsPerOrg`, blank means unlimited), banner text and toggle.
- Bounded by `campaignMaxPct`. Overlapping campaigns for the same audience: the highest multiplier wins and a Sentry breadcrumb is logged.

---

## 13. Identity dedupe

One-time bonuses (welcome, anniversary) and the top-up bonus monthly cap are checked against identity, not just the org, so one person or company cannot farm them by opening several orgs.

- Identity keys: PAN, GSTIN-derived PAN (characters 3 to 12 of a GSTIN are the PAN), and Aadhaar for individuals.
- KYC already stores `panNumber` and `aadhaarEncrypted` on `Org` and `Client` (see `lib/kyc/aadhaarVault.ts`). Rewards does not store another copy. It stores only `Org.identityHashes`: `HMAC-SHA256(normalised value, REWARDS_IDENTITY_HMAC_SECRET)` for each key, recomputed whenever KYC ID numbers change.
- Normalise before hashing: uppercase and trim PAN, digits only for Aadhaar.
- HMAC with a pepper, not plain SHA-256, because PAN and Aadhaar are small enough to brute force.
- **An org with no identity hash cannot receive a one-time bonus.** The bonus waits as "Complete your KYC to claim your 100 points" and is granted once KYC numbers arrive.
- This never stops a person from owning several orgs. It only stops the same identity claiming a one-time bonus twice.

---

## 14. Notifications and emails

Use the existing systems: `lib/notifications/emit` for the in-app inbox, `lib/email` (Resend) for email.

| Event | In-app | Email | To |
|---|---|---|---|
| Points unlocked (delivery or payment) | Yes | No (batched into a weekly summary) | Org |
| Points redeemed by a member | Yes | No | Org admins |
| Milestone reached | Yes | Yes | Org |
| Tier up | Yes | Yes | Org |
| Tier down pending (warning) | Yes | Yes | Org |
| Welcome, anniversary, top-up bonus | Yes | Yes | Org |
| Points expiring in 30 days | Yes | Yes | Org |
| New org-specific coupon | Yes | Optional per coupon | Org |
| Campaign launch | Optional | Optional | Audience |

BA client emails are never used for rewards. Rewards talk only to the org.

---

## 15. Data model

New Prisma models, parallel to `Wallet` and `WalletTransaction`. Schema changes are additive and go out with `db push` (no migrations directory in this repo).

### Ledger

- `RewardAccount`: `orgId` unique, `availablePoints`, `pendingPoints`, `lifetimeEarned`, `lifetimeRedeemed`, `currentTier`, `tierSince`, `tierPinnedUntil`, `downgradeStrikes`. Balances are a cache; the ledger is the truth.
- `RewardTransaction`:
  - `type`: `EARN`, `WELCOME_BONUS`, `MILESTONE_BONUS`, `ANNIVERSARY_BONUS`, `TOPUP_BONUS`, `COUPON_BONUS`, `REDEEM`, `REDEEM_REFUND`, `EXPIRE`, `VOID`, `ADJUSTMENT_CREDIT`, `ADJUSTMENT_DEBIT`
  - `status`: `PENDING`, `AVAILABLE`, `CONSUMED`, `EXPIRED`, `VOIDED`
  - `points` (always positive), `remainingPoints` (for batches), `balanceAfter`
  - snapshots: `tierAtEarn`, `earnRatePctApplied`, `paymentFactorApplied`, `rewardBaseApplied`, `configVersionUsed`
  - links: `shipmentId`, `campaignId`, `couponId`, `walletTransactionId` (top-up bonus)
  - `vestedAt`, `expiresAt`, `createdByUserId`, `createdByName`, `notes`
- `RewardRedemptionAllocation`: `redeemTxnId`, `batchTxnId`, `points`.

### Score and tiers

- `LoyaltyScoreSnapshot`: `orgId`, `periodMonth`, `score`, `factors` (JSON of value, weight, contribution per factor), `tier`, `configVersionUsed`. Unique on `(orgId, periodMonth)`.
- `RewardTierPin`: `orgId`, `tier`, `reason`, `expiresAt`, actor.

### Coupons

- `Coupon`: `code` (nullable for auto-applied), `kind` (`PUBLIC`, `ASSIGNED`, `AUTO`), `type` (`PERCENT_OFF`, `BONUS_POINTS`), `percentOff`, `maxDiscountRupees`, `bonusMultiplier`, `bonusFlatPoints`, eligibility JSON (section 9.3), `validFrom`, `validTo`, `maxRedemptions`, `maxPerOrg`, `redemptionCount`, `isActive`, actor fields.
- `CouponAssignment`: `couponId`, `orgId` (for `ASSIGNED`).
- `CouponRedemption`: `couponId`, `orgId`, `shipmentId`, `discountAmount`, `status` (`APPLIED`, `RELEASED`), unique on `(couponId, shipmentId)`.

### Config

- `RewardConfig`: versioned, every knob in section 20, retained on every publish. `version` is bumped on publish; the live config is the highest published version.
- `RewardTier`, `RewardScoreFactor`, `RewardMilestone`, `RewardCampaign`, `RewardChargeRule`: rows tied to a config version.
- Award guards: `RewardMilestoneAward (orgId, milestoneId)`, `RewardAnniversaryAward (orgId, year)`, `RewardWelcomeAward (orgId)` plus identity lookup.
- `RewardAudit`: append-only log of config publishes, tier pins, manual adjustments, coupon and campaign actions (actor, time, action, before, after).

### Additions to existing models

- `Shipment`: `rewardBaseAmount`, `pointsEarned`, `pointsRedeemed`, `couponId`, `couponDiscount`, `netPayable`.
- `ShipmentInvoice`: `discountAmount`, `pointsDiscountAmount`, so the PDF can print both lines.
- `Org`: `identityHashes` (string array, indexed for lookup).

Reward enums and shared types live in plain modules under `lib/rewards/`, never in a `"use server"` file (Next 16.2.6 forbids type exports there).

---

## 16. Where it hooks into the code

| Moment | Where | What rewards does |
|---|---|---|
| Rate shown | `components/booking/RateOptionPicker.tsx`, `components/rate-calculator/RateResultCard.tsx` | Shows "Earn about ₹X" per option, from a pure estimator in `lib/rewards/estimate.ts` |
| Booking confirm | `actions/book/createShipment.action.ts` atomic transaction, and the domestic path | Apply coupon, redeem points with allocations, debit net payable, create PENDING earn, snapshot everything |
| Delivered | Today DELIVERED is written from several places: `lib/tracking/carrierStatus.ts`, `lib/services/shipmentTracking.service.ts`, `lib/booking/domesticStatusTransition.ts`, and ops status changes. Phase 1 adds one `lib/rewards/onShipmentStatus.ts` entry point that every writer calls inside its transaction | Vest (if prepaid, or if paid), welcome, milestones |
| Payment collected or written off | `lib/wallet/collections.ts` | Vest on full collection, void on write-off |
| Cancelled | Cancellation path | Void pending earn, refund allocations, release coupon |
| Top-up | Razorpay verify and webhook, admin manual credit | Create pending top-up bonus |
| Invoice render | `lib/inngest/functions/generateShipmentInvoice.ts`, `lib/invoices/tax/money.ts` | Discount lines, new total invariant |
| Scheduled jobs | Inngest cron functions (pattern in `lib/inngest/functions`) | Daily: expiry, expiring-soon nudges, anniversary, top-up bonus unlock check, nightly ledger reconciliation. Monthly: score and tier recompute |

The nightly reconciliation compares `RewardAccount` balances to the ledger sum and alerts Sentry on any mismatch. It never auto-corrects.

---

## 17. Admin panel

Lives at `app/(arena)/arena-dashboard/rewards`. Money material, so admin-only, with the rest of the arena team seeing none of it.

- **Program config**: every knob in section 20, edited as a draft and published as a new version.
- **Score and tiers**: factor on/off, weights, normalisation targets, tier cut-offs, rates, expiry. A live chart shows how many orgs would sit in each tier under the draft.
- **Simulator**: replays the last N months of real shipments read-only through the draft config and shows, side by side with live: points issued, tier distribution, cost as % of markup, outstanding liability. Nothing is written.
- **Coupons**: create, edit, pause, assign to orgs, see redemptions, discount given, and bookings driven.
- **Campaigns**: create, schedule, pause, see usage.
- **Milestones and bonuses**: edit ladder, welcome, anniversary, top-up slabs.
- **Charge classifier**: view unclassified lines and fix keyword rules.
- **Per-org panel** on the existing client detail page: balance, tier, latest score snapshot with factor breakdown, ledger, coupons used, and actions (adjust points, pin tier).
- **Liability report**: outstanding available points in rupees, pending points, expiring next 30/90 days, issued vs redeemed vs expired by month, discount given as % of markup. Needed for finance; points outstanding are a liability in the books.

### 17.1 Protection (D18)

- Every page and action calls `requireArenaAdmin()` (`utils/arena-auth.ts`).
- Publishing config, adjusting points, pinning a tier, and creating or activating a coupon or campaign also require **Clerk re-verification** (the user re-enters password or 2FA within the last 10 minutes). Check the Clerk v7 reverification API in `node_modules/@clerk/nextjs` before building.
- Hard bounds in code that the panel cannot exceed (section 20).
- Every publish shows a before and after diff and needs an explicit confirm.
- Everything is written to `RewardAudit`.

---

## 18. Client experience

### 18.1 Wallet page, Rewards tab

- Hero: available points as rupees. Pending points below it, with the reason.
- Tier card: tier name, its earn rate and expiry in plain words, progress to the next tier, up to three hints, and a downgrade warning when relevant.
- "Your offers": assigned and auto-applied coupons the org can use now, with conditions in one line each.
- Next milestone progress, counted on delivered shipments.
- Expiring soon callout with rupee value and date.
- Active campaign banner.
- Ledger in plain language with the shipment number as a link ("+187, shipment ARN-240128") and the member's name on redemptions.
- "How rewards work" explainer dialog, auto-shown once.

### 18.2 Booking flow

- Rate options show "Earn about ₹X" (D16), using the org's current tier and payment mode. Labelled "about" because coupons and later changes can move it.
- Review step: coupon field plus chips for assigned and auto-applied offers, then a "Use points" control with the maximum pre-filled and editable. A live summary shows gross, coupon, points, net payable, and points to be earned.
- Any trimming by caps or the margin guard is explained in one sentence.
- Confirmation shows points earned (pending) and points used.

### 18.3 Dashboard

A compact card: balance, tier, and progress to the next milestone.

### 18.4 Confetti

Subtle, single short burst (canvas-confetti), on: tier up, milestone reached, welcome bonus, anniversary bonus. Not on every redemption.

### 18.5 Loading states

Every rewards surface uses granular shadcn `Skeleton` placeholders for the dynamic values only (balance, tier, ledger rows), sized to the final content so there is no layout shift. Static labels and headings render immediately.

---

## 19. Help docs (ships with each phase)

Per `AGENTS.md`, each phase updates `lib/help/content/` in the same commit and runs `npm run test:server`.

- Customer article (audiences `standard`, `ba`): how points work, tiers and how to move up, coupons, redemption limits by mode, expiry, why something is pending. Thresholds are read from the reward config, not typed in.
- Ops article (`arena-ops`): what ops sees on a shipment (discounts, net payable to collect at the hub).
- Admin article (`arena-admin` only): config, simulator, coupons, campaigns, liability report.
- A changelog entry per release, tagged for the audiences it matters to.
- No vendor names in any customer block.

---

## 20. Default configuration and hard bounds

Every value here is admin-editable with no deploy, except the hard bounds, which live in code.

| Knob | Default | Hard bounds |
|---|---|---|
| Point value | 1 point = 1 rupee | fixed |
| Tier cut-offs | 0 / 250 / 500 / 750 (placeholder) | 0 to 1000, ascending |
| Tier earn rates | 1.0 / 1.5 / 2.0 / 2.5% (placeholder) | 0 to 5% |
| Tier expiry | 12 / 12 / 18 / 24 months | 6 to 36 months |
| Score factors and weights | section 5.1 (placeholder) | weights sum to 100% |
| downgradeGraceMonths | 3 | 1 to 6 |
| payAtHubMultiplier | 0.8 | 0.5 to 1.0 |
| maxEarnPct | 3% | 0 to 5% |
| campaignMaxPct | 6% | 0 to 10% |
| maxPointsPerShipment | 5,000 | 100 to 50,000 |
| Redeem minimum total | intl 2,000 / domestic 300 | 100 and up |
| Redeem cap | 20% / 20% | 5 to 40% |
| Minimum points per redemption | 50 | 1 to 500 |
| maxDiscountShareOfMarkup | 0.5 | 0.1 to 0.8 |
| refundMinValidityDays | 30 | 7 to 90 |
| Welcome bonus | 100, on | 0 to 1,000 |
| Milestones | 10:200, 25:400, 50:750, 100:1,500, 250:4,000 | bonus 0 to 10,000 |
| Anniversary bonus | 300, on | 0 to 2,000 |
| Top-up bonus slabs | 10k:1%, 25k:1.5%, 50k:2% | 0 to 3% |
| Top-up bonus caps | 1,500 per top-up, 3,000 per month | 0 to 10,000 |
| Coupon percent off | per coupon | 1 to 50% |
| Excluded org ids | Arena org, test orgs | |

---

## 21. Open items

| Item | Owner | Blocks |
|---|---|---|
| CA confirms that coupons and redeemed points can be shown as a pre-supply discount that lowers taxable value, for both domestic and zero-rated export shipments | Finance / CA | Phase 2 go-live (phase 1 can build behind a flag) |
| Tier names, score factor weights, normalisation targets, cut-offs, earn rates per tier | Management | Phase 4 go-live (engine and simulator can be built on placeholders) |
| Top-up bonus slabs and caps | Management | Phase 6 |
| Which test orgs to exclude | Ops | Phase 1 |

---

## 22. Build phases

Each phase ships on its own, behind a `REWARDS_ENABLED` config switch, with help docs and a changelog entry.

1. **Points core.** Schema, `lib/rewards` engine (pure functions with unit tests), charge classifier for every live vendor, reward base snapshot, PENDING earn at booking, one status entry point for vesting and voiding, collections hook (paid / written off), expiry job, reconciliation job, welcome bonus with identity hashes, milestones, anniversary. Everyone earns at a single interim rate until tiers ship. Read-only Rewards tab and "Earn about ₹X" on rate cards.
2. **Redemption and invoices.** Use points at review, confirm-time validation, allocations, refund on cancel, margin guard, net payable for wallet and hub collection, invoice discount lines and the new total invariant. Needs CA sign-off before go-live.
3. **Coupons.** Percent-off and bonus-points coupons, public, assigned, and auto-applied, admin coupon screens.
4. **Score and tiers.** Monthly score job, snapshots, tier rules with grace, pins, customer tier card and hints, tier-based expiry. Needs management numbers before go-live.
5. **Admin panel.** Full config editor with versioning, simulator, liability report, campaigns, re-verification on sensitive actions. (Basic admin read-only views ship with phase 1 so ops can support customers.)
6. **Extras.** Wallet top-up bonus, campaign banners, notification and email set, weekly summary email, confetti.

---

## 23. Phase 1 build notes (2026.12.25)

Built, behind `REWARDS_ENABLED` plus `REWARDS_PROGRAM_START` (both required; see `env.example`).

| Piece | Where |
|---|---|
| Schema: `RewardAccount`, `RewardTransaction`, `RewardIdentityClaim`, `Shipment.rewardBaseAmount` and `pointsEarned` | `prisma/schema.prisma` |
| Config as code, version `code-1` | `lib/rewards/config.ts` |
| Charge classifier, reward base, earn formula, vesting rules, dates, milestones, identity hashes (pure, unit tested) | `lib/rewards/{classify,base,earn,identity,estimate}.ts`, `utils/rewards.test.ts` |
| PENDING earn written in the booking transaction, base and points frozen on the shipment | `actions/book/createShipment.action.ts` |
| One sync entry point for vest, void and restore, plus welcome and milestones | `lib/rewards/ledger.ts` `syncShipmentRewards` |
| Hooks: ops status change, carrier tracking, hub payment, reversal, write-off | `companySideBookings.action.ts`, `domesticStatusTransition.ts`, `paymentCollection.action.ts` |
| Daily job: expiry, catch-up resync, held welcome bonuses, anniversaries, reconciliation | `lib/inngest/functions/rewardsDaily.ts` |
| Customer Rewards tab on the wallet page; "Earn about ₹X" on booking rate cards | `components/rewards`, `app/(tenant)/wallet`, `components/booking/RateOptionPicker.tsx` |
| Admin read-only Rewards card on the account page | `components/accounts/detail/AccountRewardsCard.tsx` |
| Help: customer guide (listed only while switched on), admin guide, changelog | `lib/help/content/rewards.ts`, `changelog.ts` |

Where the build differs from the spec above, and why:

1. **Hooks run after the commit, not inside the caller's transaction** (section 16). A rewards fault must never fail a status change or a payment. `syncShipmentRewards` reads current state, so it is idempotent, and the daily job resyncs any earn left out of step, so a missed call heals within a day.
2. **No `Org.identityHashes` column** (section 13). Hashes are computed from the org's KYC numbers when a bonus is claimed, and the claim is recorded in `RewardIdentityClaim`, unique on `(claimKey, identityHash)`. Same guarantee, nothing to keep in step with KYC edits.
3. **No separate award guard tables** (section 15). `RewardTransaction` is unique on `(orgId, bonusKey)`, with keys `WELCOME`, `MILESTONE:25` and `ANNIVERSARY:2027`.
4. **Phase 1 voids by status.** A voided earn is the same row with status `VOIDED`, not a separate `VOID` row; undoing a cancellation or a write-off flips it back to `PENDING`. The `VOID` type is reserved for phase 2.
5. **Welcome bonus at launch:** paid on an org's first rewards-earning booking that vests, so existing customers get it on their first delivered booking after launch. **Confirm or change before go-live.**
6. **Milestones at launch:** a milestone the org had already passed on `REWARDS_PROGRAM_START` is not paid; the progress bar still counts lifetime deliveries. Without this, an org with 120 deliveries would collect four bonuses on day one. **Confirm or change before go-live.**
7. **Interim rate** is 1% (the lowest placeholder tier) with 12 month expiry for everyone until phase 4.
8. **Excluded orgs** come from `REWARDS_EXCLUDED_ORG_IDS`; Arena's own org (`ARENA_ORG_ID`) is always excluded.

Left for later phases: "Earn about ₹X" on the standalone rate calculator (booking cards only for now), notifications and emails (phase 6), redemption allocations, coupons, audit log and admin-editable charge rules (their phases).

Before switching it on: `npx prisma db push`, set the four `REWARDS_*` variables, redeploy, and sync the app to Inngest so `rewards-daily` is registered.

---

## 24. Phase 2 build notes (2026.12.25)

Built, behind `REWARDS_REDEMPTION_ENABLED=true` on top of the phase 1 switches. Separate so points can go live before the CA signs off on the GST treatment (section 21).

| Piece | Where |
|---|---|
| Schema: `RewardRedemptionAllocation`, `Shipment.pointsRedeemed` and `netPayable`, `ShipmentInvoice.pointsDiscountAmount` | `prisma/schema.prisma` |
| Redeem knobs (per mode minimum and cap, minimum points, margin share, refund validity); config version `code-2` | `lib/rewards/config.ts` |
| Limits, margin guard, request check, customer messages, FIFO plan, refund expiry (pure, unit tested) | `lib/rewards/redeem.ts`, `utils/rewards.test.ts` |
| Spend inside the booking transaction: limits re-run on the balance read there, conditional account decrement, conditional batch updates, REDEEM row and allocations | `lib/rewards/ledger.ts` `redeemPointsForBooking`, `actions/book/createShipment.action.ts` |
| Refund on cancel through `syncShipmentRewards`, each allocation back to its batch with the 30 day floor; daily job catches missed refunds | `lib/rewards/ledger.ts` |
| Wallet debited the net; pay at hub collections, queue totals and aging chase the net | `createShipment.action.ts`, `lib/wallet/collections.ts` `collectionDue`, `adminLedger.ts`, `adminQueries.ts`, `paymentCollection.action.ts` |
| Invoice: negative "Discount (reward points)" line, total equals the net, invariants extended and property tested | `lib/invoices/tax/money.ts`, `build.ts`, `utils/invoiceMoney.test.ts` |
| "Use reward points" on the review step, off by default, amount committed on blur | `components/booking/PointsRedeemPanel.tsx`, `ReviewStep.tsx`, `BookingWizard.tsx` |
| Shipment pages: points used and amount paid (tenant pricing, ops hero) | `app/(tenant)/shipments/[id]`, both ops booking pages |
| Help: customer guide section and invoices note (shown only while switched on), admin and ops guides, changelog | `lib/help/content/` |

Where the build differs from the spec above, and why:

1. **One negative discount line, not a pro rata cut on each charge** (section 11). Every line on a booking invoice carries the same rate, so a single negative line lowers taxable value and GST by exactly the same amount and the customer can see it. Show this to the CA with the rest of D1.
2. **A changed request fails, it is not trimmed** (section 8.2). If the balance or limits no longer allow the number the customer confirmed, the booking is refused with a clear message and nothing is charged; the review step resets points and reloads the balance. Charging a different total from the one on screen would be worse.
3. **`quotedTotal` stays the gross service price.** `netPayable` is written only when points come off; null keeps the old meaning, so old bookings and every quotedTotal reader are untouched.
4. **Refunds go back by status, not by a `REDEEM_REFUND` row.** The REDEEM row moves to `VOIDED` and its allocations are marked refunded. A refund row would double count against the batches.
5. **Undoing a cancellation does not take refunded points again.** They may already be spent. It is reported to Sentry for a manual adjustment.
6. **A write-off keeps redeemed points spent.** Only the cash part went unpaid.
7. **"Use points" starts off**, with the maximum filled in once turned on (section 18.2 says pre-filled). Points are never spent without the customer choosing to.
8. **Minimum points is a balance threshold, not a per-booking minimum** (section 8.1). The margin guard allows only about ₹24 on a ₹377 domestic booking at 15% markup, so "at least 50 per redemption" blocked every booking under about ₹1,350. Now the balance must reach 50 before points can be used, then any amount up to the booking's limit.

Left for later: coupons (phase 3, the limits already take a `couponDiscount`), the "points earned" note under the invoice totals, points on the confirmation screen and email, and a credit note path for cancelled invoiced bookings (none exists today for any booking).

Before switching it on: CA sign-off, `npx prisma db push`, set `REWARDS_REDEMPTION_ENABLED=true`, redeploy.

---

## 25. Phase 3 build notes (2026.12.25)

Built, behind `REWARDS_COUPONS_ENABLED=true` on top of `REWARDS_ENABLED`. Separate from redemption so each can go live on its own; percent off coupons are an invoice discount, so this also waits on CA sign-off. Admins can create coupons while it is off.

Where things live:

- Pure rules: `lib/rewards/coupons.ts` (codes, account checks, booking checks, discount, best auto offer, admin validation and bounds). `lib/rewards/checkout.ts` works out gross, coupon, points, net and points earned for the review step, and the wizard submits from the same call.
- Database: `lib/rewards/couponLedger.ts` (offers for an org, typed code lookup with the wrong-code limit, plan before the transaction, apply inside it, release on cancel). Admin reads in `lib/rewards/couponAdmin.ts`, actions in `actions/rewards/adminCoupons.action.ts`, customer code check in `actions/rewards/checkCouponCode.action.ts`.
- Screens: `components/booking/CouponPanel.tsx` (review step), "Your offers" in `components/rewards/RewardsPanel.tsx`, admin at `/arena-dashboard/rewards/coupons` (list, new, detail with account list and uses, edit).
- Schema: `Coupon`, `CouponAssignment`, `CouponRedemption`, `CouponCodeAttempt`, `RewardAudit`; `Shipment.couponId` and `couponDiscount`; `ShipmentInvoice.discountAmount`; `RewardTransaction.couponId` and `couponBonusPoints`.

Where it differs from the spec:

1. **Eligibility is typed columns, not a JSON blob.** A bad rule cannot be saved and every check is a plain comparison. Left out for now: tiers (phase 4) and domestic zones (zones are per courier, not a stable property of a booking). "Specific org ids" is the `ASSIGNED` kind.
2. **Bonus points are folded into the booking's EARN row**, not a separate `COUPON_BONUS` row. The row records `couponId` and `couponBonusPoints`, and the points vest, void and expire with the booking. `COUPON_BONUS` stays reserved.
3. **The coupon is never trimmed at confirm.** The spec trims points first, then the coupon. The review step does exactly that (the coupon is capped at the margin guard, points get what is left), but at confirm a coupon whose amount changed refuses the booking instead, as points do, so nobody is charged an amount they did not see.
4. **Percent off is taken off the tax inclusive total**, like points, capped at the coupon's rupee maximum and the margin guard. Economically the same as a percent off the pre-tax price.
5. **Race safety**: the conditional count increment on `Coupon` both enforces `maxRedemptions` and locks the coupon row, and the per-org count runs after it, so concurrent bookings cannot exceed either limit.
6. **Locked after use**: once any booking has used a coupon, its code, kind and effect cannot be edited (invoices and ledger rows already describe it). Rules, dates and limits stay editable.
7. **Re-verification**: create, edit, switch on and changing the account list need a Clerk re-verification within 10 minutes (`has({ reverification: "strict" })` on the server, `useReverification` in the client). Pausing does not. Everything is written to `RewardAudit`.
8. **The coupons admin page** and its route are admin-only in the sidebar and `proxy.ts`, like wallets.
9. **Undoing a cancellation** does not take the coupon use again, matching points.

Left for later: coupon notifications (phase 6), campaign banners, flat rupee and free pickup coupon types, bulk unique codes, tier eligibility (phase 4), and the "points earned" line on the invoice.

## 26. Phases 4 to 6 build notes (2026.12.25)

What was built:

- **Live config.** `lib/rewards/configSchema.ts` (knobs, bounds check, diff) and `lib/rewards/liveConfig.ts`: the highest `RewardConfigVersion` row, else the code defaults (`code-4`). Held in memory 60 seconds per instance; a publish clears its own instance. Ledger rows record `db-N` or `code-4`. Coupon bounds and `REWARDS_BOUNDS` stay in code.
- **Score and tiers.** `lib/rewards/score.ts` (pure), `lib/rewards/tiers.ts` (inputs, earn tier, pins, monthly run), `lib/inngest/functions/rewardsMonthly.ts` (08:00 IST on the 1st, scores the previous IST month, idempotent on `LoyaltyScoreSnapshot (orgId, periodMonth)`). Behind `REWARDS_TIERS_ENABLED`; while off everyone earns the interim rate and expiry.
- **Campaigns.** `lib/rewards/campaigns.ts` (pure), `campaignLedger.ts`, `campaignAdmin.ts`, `actions/rewards/adminCampaigns.action.ts`, admin at `/arena-dashboard/rewards/campaigns`. Shown on the dashboard rewards card, the Rewards tab notice, the booking estimate and review line.
- **Admin.** `/arena-dashboard/rewards` overview (`lib/rewards/report.ts`), `/settings` (editor, simulator in `lib/rewards/simulate.ts`, publish with diff and note, version list), account card with tier, pin, score factors, adjust points and pin tier (`actions/rewards/adminAccounts.action.ts`). Sidebar "Coupons" became "Rewards".
- **Top-up bonus.** `grantTopUpBonus`, `unlockTopUpBonuses`, `voidPendingTopUpBonuses` in `ledger.ts`; Razorpay webhook and manual credits with the new `WalletTransaction.customerPayment` tick. Behind `REWARDS_TOPUP_BONUS_ENABLED`.
- **Notifications.** `lib/rewards/notify.ts`, kind `REWARDS`, inbox plus email to `Org.email`; weekly summary in `rewardsWeekly.ts` (Mondays 09:00 IST, only accounts with activity). Confetti in `components/rewards/Celebrate.tsx`, once per moment per browser, off under reduced motion.
- **Leftovers.** Points earned on the confirmation screen, the BOOKED email (never to a BA's client) and the tax invoice footer (`ShipmentSnapshot.pointsEarned`). Credit note on cancel: `lib/inngest/functions/issueCreditNote.ts`, event `shipment/cancelled`, behind `INVOICE_CREDIT_NOTES_ENABLED`.

Where it differs from the spec:

1. **Hooks run after commit**, as in phase 1: tier, campaign and top-up writes never fail a booking or a payment, and the daily job catches up.
2. **The redeem notification goes to the whole org.** The inbox cannot target org admins only.
3. **The hold penalty counts ON_HOLD status events** in the last 12 months, the only record of a hold.
4. **The campaign per-account cap is soft**: counted at plan time, so two simultaneous bookings can both pass it.
5. **A manual wallet debit voids all of the org's pending top-up bonuses**, not only the one it relates to. Simple and safe; ops can re-grant by adjustment.
6. **The top-up monthly cap is per identity** (PAN or Aadhaar hash across orgs), falling back to per org when an org has no hashes.
7. **The help centre prints the code defaults.** After a publish, the Settings page and the customer's Rewards tab show the live numbers.
8. **No charge-classifier admin.** Classification stays in code (`lib/rewards/classify.ts`).
9. **The simulator leaves out bonuses and campaigns**, and caps at 20,000 shipments.
10. **Credit notes wait 24 hours** after cancel and only issue if still cancelled. The credit note row is stored `CANCELLED` like the invoice it reverses, so both drop out of paid totals; its PDF has no status mark and says any refund is credited separately. Cancelling still does not refund the wallet.
11. **Campaign creation sends no notification.** The banner carries it; a blast to every account was left out.

Still open: `npx prisma db push` (new tables and columns), CA sign-off on credit notes, real numbers for tiers, score targets and top-up slabs (placeholders in `config.ts` until published from Settings).
