# UI/UX review and redesign logbook

A working logbook for making the Arena platform feel premium, considered and easy to use. It holds what was looked at, what was found, what other products do, the decisions taken, and the plan. Add to the log at the bottom as work happens; do not rewrite history above it.

Companion: a two-page handwritten summary at `docs/samples/uiUxReview-summary.pdf`.

---

## 0. Decisions so far

| # | Decision | Chosen | Date |
|---|----------|--------|------|
| D1 | How far brand colour goes | **Restrained brand.** One Arena blue for primary actions, active nav, links, focus, selection. Gold only for tiny moments (rewards, a "best value" mark). Everything else neutral. | 2026-12-25 |
| D2 | Whose experience goes first | **Customers first** (standard orgs and Business Associates). Arena ops gets the same foundations, then its own pass. | 2026-12-25 |
| D3 | Size of change | **Foundations plus key screens.** New tokens and shared components, then rework 5 to 6 key screens. Weeks, not months. | 2026-12-25 |
| D4 | Dark mode | **Later.** Ship light first, but every new token must have a dark value so it can be switched on. Built for the new look on 2026-12-26, then switched off the same day at the user's request: kept for later, no way to turn it on in the app (see the log). | 2026-12-25 |

| D5 | Typeface | **Geist** for titles, big numbers and UI; Geist Mono for ARNs, AWBs and codes. Replaces Inter. | 2026-12-25 |
| D6 | Density | **Comfortable for customers** (44px rows, generous spacing), **compact for Arena ops**. | 2026-12-25 |
| D7 | Navigation | **Quieter sidebar plus a real "Book shipment" button** at the top. No top nav, no icon-only rail. | 2026-12-25 |
| D8 | Home screen | **"Needs you" to-do list first**, then shipments in motion, then a quiet stat row. | 2026-12-25 |
| D9 | Rate results | **Keep today's cards grid.** One card marked "Best value" (subtle blue border, gold star), "Cheapest" and "Fastest" tags where they apply. | 2026-12-25 |
| D10 | Booking flow | **Wizard plus a sticky summary rail** on the right; completed steps editable on the left. | 2026-12-25 |
| D11 | Status in lists | **Dot plus label plus a thin 5-step progress bar** for shipments in motion. | 2026-12-25 |
| D12 | Signature touches | **Carrier logos done properly, Cmd K plus shortcuts, micro-interactions.** Route visual (origin-to-destination arc) not chosen for now. | 2026-12-25 |
| D13 | Logo | **Trace the existing mark and wordmark to SVG in-house**, transparent background, same design. | 2026-12-25 |
| D14 | Mobile | **Desktop only for now.** Mobile must not break, but nothing is designed mobile-first. | 2026-12-25 |
| D15 | Rollout | **Ship behind a toggle**: new look to a few accounts first via a feature flag, collect feedback, then switch everyone. | 2026-12-25 |

D1 replaces the earlier standing rule "default shadcn styles, colour only for functional cues". That rule kept the app safe but is the single biggest reason it reads as flat and generic (see 2.1).

---

## 1. Summary in one screen

**The problem is not ugliness. It is sameness.** Every element on every page is drawn at roughly the same size, weight, colour and box. When everything is equally loud, nothing is important, so the eye has nowhere to land.

Six root causes, in order of impact:

1. **No brand colour at all.** The theme is pure greyscale (`app/globals.css`, every token has chroma 0). Primary buttons are near-black. The logo is blue and gold; the app is neither.
2. **A two-step type scale.** 980 uses of `text-xs` and 874 of `text-sm`, against 27 of `text-lg` and 21 of `text-xl`. Plus 166 uses of 10px and 11px text. Almost everything is small, so size cannot signal importance.
3. **Grey on grey.** 1,478 uses of `text-muted-foreground`. Labels, values, hints and metadata all fade to the same grey.
4. **Every block is a card with a border.** Equal boxes, equal gaps, equal weight. A dashboard of six identical cards tells you nothing about which one matters.
5. **No shared page frame.** 17 different `<h1>` styles, 6 different page widths, three different page paddings. Each page feels like a different app.
6. **The shadcn, Inter and Lucide defaults, untouched.** This exact combination is what people now recognise as "AI made". The sign-in page is the purest example.

**What we do about it, in one line each:**

- Bring in Arena blue, restrained, as the one accent.
- A real type scale with a display size, and numbers that look like numbers.
- One primary thing per screen, made obviously bigger than everything else.
- Fewer boxes: group by space and type, keep cards for things you act on.
- One `PageHeader`, one page width system, one status pill.
- A handful of "power" features that make it feel considered: Cmd K, global search by ARN or AWB, keyboard shortcuts, recent items, smart defaults, instant feedback.

---

## 2. Diagnosis in detail

Method: read the theme, the root layouts, the sidebar, and the main customer and ops screens; counted class usage across all 472 `.tsx` files in `app/` and `components/`; screenshotted the sign-in page (every other page needs a Clerk session, so those were reviewed from code). Numbers below were measured on 2026-12-25.

### 2.1 Colour: there is none, then there is too much

- `app/globals.css`: `--primary: oklch(0.205 0 0)`, `--ring`, `--accent`, all five `--chart-*` tokens, sidebar tokens: chroma 0. The only coloured token is `--destructive` (and, oddly, `--sidebar-primary` in dark mode only).
- The page canvas is `bg-slate-50` (a cool blue-grey) while the theme is neutral grey, and the header is `bg-white`. Three slightly different greys meet at every edge.
- Then status colour arrives with no system behind it. `utils/statusConfigColors.ts` gives shipment statuses **nine hues**: amber, blue, indigo, orange, sky, red, violet, emerald, grey. Across the app: amber 257 uses, emerald 209, red 125, slate 111, blue 60, sky 42, violet 29, green 19, orange 16, rose 15, teal 12, indigo 12, purple 5.
- Result: the chrome is colourless, so the only colour on screen is badges, and they are a rainbow. Colour should mean something. Here it mostly means "a different enum value".

### 2.2 Type: one size fits nothing

| Class | Uses |
|-------|------|
| `text-xs` | 980 |
| `text-sm` | 874 |
| `text-base` | 79 |
| `text-2xl` | 86 |
| `text-lg` | 27 |
| `text-xl` | 21 |
| `text-3xl` | 17 |
| `text-[10px]` | 85 |
| `text-[11px]` | 80 |
| `text-[9px]` | 1 |

- Body text is 14px or 12px; secondary is often 10 or 11px. 10px text fails comfortable reading for many users and looks "squeezed", not refined.
- Inter is the sans; Geist and Geist Mono are also loaded in `app/layout.tsx`. Geist sans is loaded but unused, which is wasted bytes.
- Headings are differentiated only by being `font-semibold`, almost never by size.
- Good news: `app/(tenant)/shipments/[id]/page.tsx` (around line 328) already documents a proper six-step scale (Display, Lead, Stat, Heading, Eyebrow, Body, Meta). It is the best page in the app. That scale should be promoted to global tokens instead of living in one file.

### 2.3 Equal weight everywhere

- Tenant dashboard (`app/(tenant)/_dashboard/parts.tsx`): four identical `StatCard`s. "Needs your attention" (the only one that asks the user to act) looks exactly like "Delivered this month" (a vanity number).
- Arena overview: five identical stat cards, then three identical shortcut cards, then cards.
- `StatCard` puts the label and an icon at the same muted grey and the value at `text-2xl`. Every number is the same size, so none is the headline.
- Header bar: help, rewards chip, wallet chip, bell all at equal weight. Fine individually, noisy together.

### 2.4 Too many boxes

- 136 `<Card>` uses. Cards inside cards on several pages (for example Wallet Activity inside a column of cards, rewards card stacked above it).
- `SectionHeading` (small caps over a hairline) is a good, quieter alternative, but only some pages use it.
- Borders, separators and card edges all at the same `--border` grey, so structure competes with content (Linear's 2026 refresh calls this out: "borders and separators are a trap").

### 2.5 No shared page frame

- 17 distinct `<h1>` class strings. The most common is `text-2xl font-bold`, the dashboard uses `text-xl font-semibold`, shipment detail uses a mono `text-3xl font-bold`, a few hardcode `text-slate-900`.
- Page widths: `max-w-7xl` (17), `max-w-3xl` (7), `max-w-5xl` (4), `max-w-4xl` (4), `max-w-screen` (4), `max-w-6xl` (1), and the dashboard has none (`p-6`). The rates page draws its own `<main>` with `bg-muted/30`, so it looks different from its neighbours.
- Names drift: the nav says "International Rates", the page says "Rate Calculator". Title Case ("New Shipment", "Top Up Wallet") and sentence case ("Reward points", "International rates") are mixed.

### 2.6 Controls are small

- Default `Button` is `h-8` (32px), `sm` is `h-7` (28px). The dashboard's main call to action, "New Shipment", is `size="sm"`, so the most important button on the most visited page is 28px tall and black like everything else.
- Icons are mostly `h-3.5` and `h-3` (407 uses), which read as decoration rather than signals.

### 2.7 What already works (keep it)

- Loading states are excellent: granular skeletons that keep layout, a calm sheen, a list-sweep bar. This is better than most competitors.
- Shipment detail hero: big number, route as "From city, To city", key figures separated by space. This is the model.
- Booking-detail layout for ops: hero plus sticky operate rail, collapse what is done.
- Sidebar copy: every nav item has a plain-language description for the collapsed rail tooltip.
- Rate calculator keyboard help (`components/rate-calculator/KeyboardShortcuts.tsx`), with Cmd Enter to submit.
- Plain, human copy rules (no em dashes, short sentences).

### 2.8 The "AI made" tells, and which ones we have

From the research (section 3.6) and the audit. A tick means the app currently shows it.

- [x] Inter + shadcn neutral + Lucide, unmodified.
- [x] Near-black primary button, `rounded-lg` everything.
- [x] Marketing panel of "icon in a bordered square, bold line, grey line" bullets (sign-in left panel).
- [x] Grid of identical stat cards with an icon in the top right.
- [x] "Welcome back, {name}" with today's date as the page title of the dashboard.
- [x] Grey `Inbox` icon plus "No X yet" as the empty state, everywhere.
- [x] Every section is a bordered card with a title and a muted description line.
- [x] Pill badges in pastel `bg-x-50 text-x-700 border-x-200` for every enum.
- [x] Info icon tooltips sprinkled beside labels (24 `Info` icons, 59 tooltips).
- [ ] Purple gradients, glassmorphism, emoji headings (we avoided these, good).
- [x] Logo is a low-resolution raster with a starfield background (`public/arena_logo.png`), shown small and blurry.

None of these is wrong on its own. Together, with no brand decisions on top, they say "template".

---

## 3. What others do

Sources are listed in section 12. Most are the companies' own write-ups or design breakdowns, so treat them as informed observations.

### 3.1 Shiprocket (India, domestic + Shiprocket X for export)

- Rebuilt the seller dashboard in 2026 **around the questions sellers actually ask**: tracking, risk, margin loss. Not around the data they have.
- Puts risk front and centre (RTO-risk filters, NDR actions). The dashboard is a to-do list, not a scoreboard.
- Added an in-panel AI assistant (Copilot) that ships orders and schedules pickups.
- Lesson: **our dashboard should open on "what needs me today"**, not four equal counts.

### 3.2 Flexport

- Research with 85+ clients found most users clicked straight past the old dashboard to the shipment list. Dashboard 2.0 surfaced **priority shipments, exceptions and tasks**; testers found insights 30 to 40 percent faster.
- Later: role-based dashboard presets, bookmarked shipments, strong global search.
- Lesson: **exceptions first, then the list**, and let users pin what they care about.

### 3.3 Easyship and Shippo (rate comparison)

- Easyship labels options **Cheapest, Fastest, Best value** and preselects one.
- Shippo is praised as the simplest, fastest to learn, and scores highest for quick rate comparison: clean rows, one price, one delivery estimate, one button.
- Lesson: **the rate list is our core money moment.** One recommended option, clearly marked; price as the biggest thing on the row; everything else secondary.

### 3.4 Linear (calm, dense, premium)

- Designed first in opacities of black and white to settle elevation and hierarchy, then added colour.
- 2024 and 2026 refreshes both cut borders, separators and chrome: "parts central to the user's task should stay in focus, ones that support orientation and navigation should recede". Dimmed sidebar, softer contrast, fewer dividers.
- Keyboard first: Cmd K for everything, single-key shortcuts, shortcuts shown in menus.
- Lesson: **recede the chrome, raise the content**, and reward power users with the keyboard.

### 3.5 Stripe and Mercury (trust with money)

- Stripe: hierarchy from type weight and whitespace, not colour; tables are "the truth", charts summarise; right-aligned tabular figures; colour reserved for state.
- Mercury: deliberate restraint, no promotional colours, refined typography, generous space. Money looks calm and certain.
- Lesson: wallet, invoices and prices should look **calm and exact**: tabular numerals, rupee symbol set lighter than the figure, paise de-emphasised, no rainbow.

### 3.6 Why everything looks AI made (research summary)

- AI builders default to the most common patterns in their training data: Inter, shadcn, Lucide, Tailwind spacing. Without direction they fill gaps with the average.
- Fixes that recur across sources: change the defaults first (primary colour, radius, font); write down design rules so the tools stop reverting; test with real content (long names, errors, empty states); treat generated output as a wireframe and refine by hand.
- Lesson: **this document's section 5 is that written rule set.** Every future change (by people or by AI) should follow it.

### 3.7 Command palette conventions

- Cmd K / Ctrl K is the shared convention (Linear, Notion, Slack, GitHub).
- Show recents and common actions before typing; group results by type (shipment, client, page, action); show each command's shortcut beside it so people learn them; hide commands by role.

---

## 4. Principles for Arena

Six rules. Every screen review should check against these.

1. **One hero per screen.** Each page has exactly one thing that is visibly biggest: the price, the shipment number, the balance, the "needs attention" count. If two things compete, one is wrong.
2. **Recede the frame, raise the work.** Sidebar, header, borders and labels go quieter. Content, numbers and the next action get louder.
3. **Colour means something.** Arena blue means "you can act here". Status tones mean state. Nothing is coloured for decoration.
4. **Space before boxes.** Group with spacing and type first, a hairline second, a card last. Cards are for things you can click, select or act on.
5. **Numbers are first-class.** Tabular figures, right-aligned in tables, consistent rupee formatting, units set smaller and lighter.
6. **Fast and forgiving.** Every action answers within a frame (we already do this for loading). Mistakes are undoable, defaults are smart, and the keyboard always works.

---

## 5. Foundations (the design system changes)

These are the token and component changes. They are small in code and large in effect. All values have a light value now and a dark value reserved (D4).

### 5.1 Colour tokens

Logo blue sampled from `public/arena_mark.png`: about `#3870D8`, roughly `oklch(0.57 0.17 262)`. The gold plane is about `oklch(0.80 0.15 80)`.

Proposed light tokens (to tune by eye in the browser):

```css
:root {
  /* Neutrals: one family, very slightly cool so it sits with the blue */
  --background: oklch(0.985 0.002 260);   /* app canvas, replaces bg-slate-50 */
  --card: oklch(1 0 0);                   /* surfaces sit on the canvas */
  --foreground: oklch(0.20 0.01 260);     /* not pure black: softer, more premium */
  --muted-foreground: oklch(0.50 0.01 260);
  --subtle-foreground: oklch(0.62 0.01 260); /* new: only for meta, never for values */
  --border: oklch(0.92 0.004 260);
  --border-strong: oklch(0.86 0.006 260); /* new: inputs, table header rule */

  /* Brand */
  --primary: oklch(0.52 0.17 262);        /* Arena blue, a touch darker than the logo for AA text contrast */
  --primary-foreground: oklch(0.99 0 0);
  --primary-soft: oklch(0.96 0.025 262);  /* selected rows, active nav, recommended rate */
  --ring: oklch(0.57 0.17 262);
  --accent-gold: oklch(0.80 0.15 80);     /* rewards, "best value" star. Tiny doses only */

  /* Status: four tones, not nine hues */
  --tone-neutral: oklch(0.55 0.01 260);   /* draft, cancelled, expired */
  --tone-info: var(--primary);            /* booked, processing, in transit, out for delivery */
  --tone-warning: oklch(0.70 0.15 70);    /* pending payment, documents pending */
  --tone-danger: oklch(0.58 0.20 27);     /* customs hold, failed, exception */
  --tone-success: oklch(0.60 0.13 155);   /* delivered, paid */
}
```

Rules:

- Arena blue appears on: primary button, active nav item, links, focus ring, selected row or option, progress, the "recommended" rate. Nowhere else.
- Sidebar stays neutral (a quiet `--background`), not blue. The active item gets `--primary-soft` with blue text and icon.
- Charts: blue for the series that matters, neutral greys for comparison series.
- Delete every hardcoded `bg-slate-*`, `text-slate-900`, `bg-white` in pages in favour of tokens.

### 5.2 Status system

Replace the nine-hue badge set with **tone plus a progress cue**:

| Tone | Statuses | Look |
|------|----------|------|
| Neutral | Draft, Cancelled, Expired | grey dot, grey text |
| In motion | Booked, Processing, In transit, Out for delivery | blue dot, foreground text |
| Needs you | Pending payment, Documents pending | amber dot, amber text, **bold**, plus a call to action next to it |
| Problem | Customs hold, Exception, Failed | red dot, red text |
| Done | Delivered, Paid | green dot, muted text (done things should recede) |

- One `StatusPill` component: a 6px dot plus the label, no filled pastel background in tables (dense lists of pastel pills are the noisiest thing on the page). Filled pill only in hero positions.
- Where the user can act ("Pending payment"), the row also shows the action ("Pay now"). Status that asks for action is a button, not a label.
- In-motion statuses can show a tiny 5-step progress bar in the shipment list (Booked, Picked up, In transit, Out for delivery, Delivered). This gives the list shape and tells the story without colour.

### 5.3 Type

**Decided (D5): Geist replaces Inter.** It is already loaded in `app/layout.tsx` (unused), so the swap is pointing `--font-sans` at `--font-geist-sans` and removing the Inter import.

- Geist Mono for ARNs, AWBs, invoice numbers and codes only.
- `tabular-nums` on every number cell (via the `Num`/`Money` component).
- Check Geist at 12 and 13px in tables before rollout; if it feels tight, add 0.005em letter-spacing at small sizes.

Global scale (promote the shipment-detail scale to tokens):

| Token | Size / line | Weight | Use |
|-------|-------------|--------|-----|
| `display` | 32 / 38 | 600, tracking -0.02em | hero number: price, balance, shipment number |
| `title` | 24 / 30 | 600, tracking -0.015em | page title (one per page) |
| `lead` | 18 / 26 | 600 | section hero, route cities, card headline |
| `heading` | 15 / 22 | 600 | block titles |
| `body` | 14 / 21 | 400 | content |
| `label` | 13 / 18 | 500 | field labels, table headers |
| `meta` | 12 / 16 | 400, subtle colour | timestamps, helper text |

- **Floor: 12px.** Remove every `text-[9px]`, `text-[10px]`, `text-[11px]` (166 today). If something only fits at 10px it should be cut or moved, not shrunk.
- Values are `foreground`, labels are `muted`. Today both are often muted, which is why everything looks grey.

### 5.4 Spacing, radius, elevation

- Spacing rhythm on a 4px grid with three named gaps: `tight` 8, `group` 16, `section` 32 to 40. Sections on a page are separated by 32px or more, not by a card border.
- Radius: shadcn radix-nova sets 10px base. Go slightly tighter and more deliberate: 8px for inputs and buttons, 12px for cards and dialogs, full for pills. Consistent radii read as "designed".
- Elevation, three levels only:
  - `flat`: on canvas, no border (most content).
  - `raised`: white card, hairline border, very soft shadow `0 1px 2px oklch(0.2 0.01 260 / 0.04)`. For actionable cards.
  - `overlay`: popovers, dialogs, command palette: stronger shadow, no border.
- White cards on a faintly tinted canvas create depth without lines. This is most of the "premium" effect.

### 5.5 Controls

- `Button` sizes: default 36px, `sm` 32px, `lg` 40px for the one primary action on a page. Primary is Arena blue. Secondary is white with a strong border. Ghost for toolbars.
- One primary button per view. Count them during review.
- Inputs 36px, labels above at `label` size, helper text below at `meta`. Inline validation on blur, not only on submit.

### 5.6 Icons

- Lucide stays, but use fewer and use them deliberately: nav, actions, and status only. Remove decorative icons from card headers and stat cards (they add noise without meaning).
- Stroke 1.75 instead of 2 at 16px reads finer and more premium. Set once via a wrapper or CSS.
- Carrier logos (DHL, FedEx, UPS, Aramex) are the most recognisable visual asset we have. Show them cleanly and consistently on rate rows and shipments (customer surfaces only for real carriers, per `docs/carrierBranding.md`).

### 5.7 Motion

`motion` is installed and unused. Use it sparingly, never as decoration:

- 150ms fade + 4px rise when content replaces a skeleton.
- Number tick when a wallet balance or price updates.
- Layout animation when a rate list re-sorts.
- Dialog and sheet: 200ms ease-out. Respect `prefers-reduced-motion`.

### 5.8 Numbers and money

- One formatter for money everywhere: `₹ 12,450` with the symbol at 80% size and muted weight, paise only where they matter (invoices).
- `tabular-nums` on every figure (210 places already, make it the default for a `Num` component).
- Right-align numbers in tables; left-align text.
- Weights: `12.5 kg` with the unit in `meta`. Chargeable weight shown next to actual only when it differs.

### 5.9 Brand assets

- Redraw the logo as SVG (mark and wordmark separately), transparent background, no starfield. The current PNG is visibly compressed at small sizes.
- Favicon and app icon from the mark.
- A tiny brand moment: the gold plane from the mark can appear in exactly two places, the sign-in screen and the booking success screen.

---

## 6. Shared components to build or rework

| Component | Change | Why |
|-----------|--------|-----|
| `PageHeader` | New. Title (`title` size), optional description, optional meta row, right-side actions with at most one primary. Breadcrumb stays in the top bar. | Kills the 17 h1 styles. Every page starts the same way. |
| `PageContainer` | New. Three widths only: `narrow` 720 (forms, settings), `default` 1200 (most pages), `wide` full (tables, ops). Same padding. | Kills the 6 widths and 3 paddings. |
| `StatCard` | Two tiers: `hero` (big value, coloured when it needs action, with an action link) and `quiet` (small, no icon, no card, sits in a row). | Lets the dashboard have one headline. |
| `StatusPill` | New, per 5.2. Dot + label, tone-based, optional inline action. | Replaces the rainbow. |
| `EmptyState` | New. Illustration-free: one line of what this place is for, one primary action, one secondary link to help. Different copy per page. | Replaces 20+ copies of grey Inbox + "No X yet". |
| `Section` | Merge `SectionHeading` and the shipment-detail `SectionTitle` into one. | Already the right idea, needs to be the only one. |
| `DataTable` | Row height 44px, header in `label` style with a strong bottom rule and no grid lines, numbers right-aligned, hover row tint, whole row clickable, sticky header, keyboard up and down, selection with bulk bar. | Tables are where customers and ops live. |
| `Num` / `Money` | New. Formatting and typography rules from 5.8. | Money looks exact everywhere. |
| `Kbd` | Promote the one in `KeyboardShortcuts.tsx` to `components/ui`. | Needed for menus and the palette. |
| `Toast` | Sonner: move from `top-center` to `bottom-right`, drop `richColors`, use tones; add "Undo" where an action is reversible. | Top-centre rich toasts cover the header and shout. |
| Sidebar | Quieter: no group labels in caps, 13px items, active item blue-soft, "Book shipment" promoted to a primary button at the top of the sidebar, not a nav row. | The most important action should not look like a link. |

---

## 7. Screen by screen (customer app first, per D2)

### 7.1 Dashboard (`app/(tenant)/page.tsx`, `_dashboard/parts.tsx`)

Today: greeting and date, two small buttons, four equal stat cards, recent shipments, wallet activity, quotes.

Proposed order, top to bottom:

1. `PageHeader`: "Good morning, {first name}" in `title` size, no date (the date is noise, it is on their computer). Right: **"Book shipment"** primary `lg` button. Wallet top-up moves to the balance block.
2. **"Needs you" strip** (the hero). Only appears when there is something: N pending payment, N waiting on documents, N drafts, a customs hold, a low wallet. Each item is a row with a direct action ("Pay ₹4,200", "Upload invoice", "Resume draft"). If empty, one calm line: "Nothing needs you right now." This replaces the alerts stack and the "Needs your attention" stat card.
3. **In motion**: active shipments as a compact list with the 5-step progress bar and ETA, not a count. The count becomes the section's meta ("7 active").
4. A **quiet stat row** (no cards): balance (with "Add money" link), delivered this month, spend this month, reward points. Small, aligned, tabular.
5. Recent shipments table and wallet activity below, as they are, restyled.
6. First-run: when there are no shipments, the whole page becomes a 3-step setup (complete profile, add money, get your first rate), with the rate calculator inline. `OnboardingChecklist` already exists; give it the hero slot.

### 7.2 International and domestic rates (`app/(tenant)/rates`, `domestic-rates`)

This is where customers decide to spend money. It should feel the fastest and the most confident screen in the app.

- Page title matches the nav: "International rates".
- Form as a single compact row on wide screens (From, To, Weight and boxes, Type, "Get rates"), collapsing to a stack on mobile. Recent searches as chips under it ("Delhi to London, 5 kg").
- Results (D9: **keep today's cards grid**, refined):
  - **One card marked "Best value"**: subtle Arena-blue border plus the gold star (D1 allows gold here), placed first. "Cheapest" and "Fastest" tags on other cards where they differ. Tags move from pastel emerald and violet pills to the neutral tag style plus the star, so the grid stops looking like a rainbow.
  - Each card: crisp carrier logo (D12), service name, delivery estimate as a date ("Arrives by Tue 30 Dec") rather than "5 to 7 days", **price as the largest text on the card**, "incl. GST" in meta, one "Book" button. Breakdown behind a disclosure.
  - Sort and filter as a quiet toolbar; result count as meta. Cards re-sort with a smooth layout animation (D12 micro-interactions).
  - Remove the 10px "Get quote" micro-links; a single card action menu holds secondary actions (Quote, Compare, Copy).
- Compare: select up to 3 rows, a bottom bar slides up "Compare 2" (exists as ComparePanel, make it discoverable).

### 7.3 Booking wizard (`components/booking/BookingWizard.tsx`)

- Two-column layout on desktop: steps on the left, a **sticky order summary on the right** (route, boxes, chosen service, price, wallet balance after booking). Customers always see what they are buying and what it costs. Today the summary only appears at review.
- Step indicator: replace dots and a progress bar with a vertical list of steps in the left rail (done ones show a one-line summary and are clickable to edit).
- Footer: "Back" ghost, "Continue" primary. "Save & Next" becomes "Continue"; draft saving is automatic and shown as a small "Saved" in meta.
- Prefill from the rate the user picked (they already told us From, To and weight) and from the last booking (sender address, export type).
- Success screen: a real moment. Shipment number in `display`, gold plane mark, "What happens next" as 3 steps, buttons "Track", "Download label", "Book another".

### 7.4 Shipments list (`app/(tenant)/shipments`)

- Default view tabs across the top: **Needs you · In motion · Delivered · All**, with counts. Most people open this page to find one of the first two.
- Row: shipment number (mono) and client on line two; route as "Delhi → London"; progress bar for in-motion; status pill; price right-aligned; booked date in meta.
- Search box focused with `/`, accepts ARN, AWB, client, city.
- Row click opens the detail page; Cmd click opens a new tab; up and down keys move, Enter opens.
- Bulk: download labels, export CSV.

### 7.5 Shipment detail (`app/(tenant)/shipments/[id]`)

Already the best page. Changes:

- Use the global tokens instead of local ones.
- Put the **current status and the next step** in the hero, beside the number: "In transit, arrives by Tue 30 Dec" with the progress bar. Today the price is the hero's right side; the price matters less once booked than where the parcel is.
- Actions in one place (top right): Track, Download label, Download invoice, More.

### 7.6 Tracking (`/track`, `components/tracking/TrackShipmentView.tsx`)

- Big input first, then the result: progress bar across the top (pickup, export, in transit, delivery), latest event as a sentence ("Arrived at London Heathrow, 2 hours ago"), then the timeline.
- Timeline grouped by day, newest first, with the current event highlighted and older events in muted text.
- Shareable public link for the receiver (a premium touch competitors have).

### 7.7 Wallet and invoices

- Balance in `display` size, "Add money" primary right next to it, quick amounts as chips (₹5,000, ₹10,000, ₹25,000).
- Ledger as a clean table: date, description, amount right-aligned with credits in green and a `+`, debits in foreground with a minus. Running balance column.
- Invoices: status pill, amount, due date, download. Unpaid first.

### 7.8 Sign-in and onboarding (`app/(auth)`)

The first impression and today the most template-looking screen.

- Left panel: replace the icon-bullet list with one strong line in a display size, the mark, and one real product visual (a cropped, real rate list or tracking timeline screenshot), on a very faint blue-tinted canvas.
- Clerk appearance: set its `variables.colorPrimary` to Arena blue, radius to match, font to match, so the form looks like ours, not Clerk's default.
- Onboarding: progress at the top, one question per screen, a preview of what they unlock.

### 7.9 Settings, address book, document vault, clients, quotes

- Narrow container, `Section` blocks, no cards, label column on the left on wide screens (Stripe-style settings).
- Address book and clients: list with search, inline "Use for booking" action.
- Document vault: group by status (needs upload, expiring, valid), with expiry dates as relative ("expires in 12 days").

### 7.10 Arena ops (second pass)

Same foundations, denser. Ops users are in it all day, so speed beats air:

- Overview opens on a **queue**: bookings waiting on ops, with ages ("waiting 3h") and SLA colour only when late.
- Bookings list: saved views per person, keyboard triage (J and K to move, S to set status).
- Booking detail: keep the hero plus rail; apply tokens; status control as a segmented flow rather than a dropdown.
- Invoices and manual invoicing: money styling from 5.8.

---

### 7.11 Book straight from a rate (design, not built)

**The problem today.** Rate cards end the journey. A customer who finds a price on Rates has to open Book shipment and type the route, the boxes and the weights again, then wait for the same quote a second time on the Rates step. The price they saw is not promised either; the wizard fetches afresh and can come back different.

**Found while designing (fix first, ships in both looks):** `createShipmentAction` charges the wallet whatever `selectedService.price` the browser sends. Preflight only checks it is a finite number, and `payable` is clamped at zero, so an edited request can book for ₹0. Nothing on the server re-quotes or checks a signature. Any "book from a rate" flow carries a price across pages, which makes this easier to hit, so the fix is a prerequisite, not a follow-up. Read from the code only; not tried against the live database.

**The idea in one line.** A rate card's **Book** button turns the rate into a *booking seed*: what the customer already told us, plus the service they picked, plus a price we promise for a while. The wizard opens with the seed filled in and asks only what a rate never needed.

**What carries over, and where it lands**

| From the rate form | Lands on | Note |
|---|---|---|
| Domestic or international | Type step | Answered; the step shows as done |
| Origin pincode and city | Sender (or Pickup address when it differs from the saved profile) | Street, name and phone still to fill |
| Destination country, postal code, city | Receiver | Same |
| Boxes: count, weight, size (inches converted to cm) | Items | Contents, HS codes and values still to fill |
| Declared value (international) | Items, as a hint ("you quoted with ₹X") | Also sets CSB-IV or CSB-V, as the form does today |
| Client (BA quoting for a client) | Sender: "For a client", client chosen | Sender fills from the client |
| The service picked (vendor, product, courier id) | Rates step, pinned as "Your rate" | Never shows the vendor on customer surfaces |
| Price seen on the card | Rail, from the first step | Labelled "Price on the rate card", confirmed again at Pay |

Nothing personal travels in the URL. **Book** calls a server action that checks the seed, writes it as the user's booking draft (the draft table already holds one per user), and opens `/book`. Refresh, back button and a second tab all keep working because the draft is the source.

**Keeping the price honest (decided 2026-12-26: re-quote at payment, no hold)**
- The user chose the option with no room for error or mistrust: nothing the browser says about a price is believed. When the customer presses Pay, `createShipmentAction` asks the carrier again for the exact service they chose (vendor, product, courier id) with the booking's own addresses and boxes, adds the org markup on the server, and charges that. The door pickup leg is re-quoted the same way.
- If the fresh price differs from the one on screen in either direction, nothing is charged. The action returns the new price, and Review shows old and new side by side with **Accept new price** and **Back to rates**. The customer always confirms a change (decided: always ask, up or down).
- If the carrier no longer offers that service for these details, nothing is charged, and the customer is sent back to the Rates step with that service marked unavailable.
- If the carrier API fails or times out at payment, nothing is charged, and the customer sees "We could not confirm the price with the carrier. Try again in a minute." It is sent to Sentry. A price is never guessed.
- Cost: a few seconds on Pay (a progress line on the button covers it), and one extra carrier call per booking.
- This closes the ₹0 hole for every booking, seeded or not, in both looks.

**What the wizard does differently with a seed**
1. The step bar starts with Type done. The rail shows the pinned rate from the first screen, so the customer always sees what they are booking.
2. Every prefilled field is normal and editable. Nothing is locked; editing a price-setting field just drops the pin (see the table above for which ones).
3. On the Rates step the pinned service sits first, selected, labelled "Your rate", with the others below. One Continue keeps it. If the fresh quote on this step differs from the card, the customer confirms the new price here too (always ask). If the carrier no longer offers it for the new details, the step says so and asks for another.
4. If the customer already has an unfinished booking, Book asks before replacing it (decided: ask; the draft table holds one per user).
5. On the success screen and in analytics we record that the booking came from a rate, so we can measure time from rate to paid (section 11, "How we check it worked").

**Edge cases decided in the design**
- *Weight changes on the Items step:* chargeable weight is recomputed; if it crosses the band the quote used, the pin drops and the step re-quotes.
- *Domestic courier merging and SPS/MPS:* the pin keeps the exact courier id the card was showing, so the courier placed at payment is the one the customer chose (the "never substitute a courier" rule).
- *Door pickup (international):* rates do not price the first mile; the Pickup step stays as it is.
- *Coupon and points:* applied on Review as today, on top of the held price.
- *Arena staff on the ops rates page:* no Book button; ops do not book for customers from there.
- *Old look:* the same Book button and seed work there too; this is behaviour, not styling.

**Entry points (decided 2026-12-26):** first build has **Book** on rate cards (international and domestic), **Book again** on a shipment (full addresses and contents), and **Ship to this address** from the address book. "Book this quote" on saved quotes is left for later. Each is a different seed builder feeding the same draft path.

## 8. Ease-of-use essentials

The features that make a product feel considered. Ordered by value for effort.

**High value, low effort**

1. **Global search in the header** (Cmd K or `/`): type an ARN, AWB, client name, city or page name and jump. Logistics users live on reference numbers.
2. **Command palette** (Cmd K): recents, "Book shipment", "Get rates", "Add money", "Track…", pages; grouped; role-gated (ops and admin commands only for Arena). `cmdk` is already installed and used only by help.
3. **Copy buttons on every reference number** (ARN, AWB, invoice number). One click, "Copied" toast.
4. **Relative and absolute dates**: "2 hours ago" with the exact IST time on hover.
5. **Remember last choices**: last pickup address, last export type, last destination country, last table filters and sort per table.
6. **Persistent filters in the URL** so a filtered list can be shared and survives refresh.
7. **Toasts with Undo** for archive, cancel draft, delete address.
8. **Never a dead button**: disabled buttons get a tooltip saying why ("Add a pickup address first").

**High value, medium effort**

9. **Keyboard shortcuts** with a `?` cheat sheet: `N` new booking, `R` rates, `T` track, `G S` go to shipments, `/` search, `J K` move in lists, `Esc` close. Show shortcuts in menus and the palette.
10. **Notification inbox that groups by shipment** and offers the action inline.
11. **Contextual help**: a "?" on complex steps (KYC, export type, CSB4 vs commercial) that opens the matching help article in a side sheet, not a new page. Help content already exists in `lib/help/content/`.
12. **Inline validation** with plain-language errors next to the field, and a summary at the top of the step only when there are several.
13. **Re-book**: "Book again" on any past shipment pre-fills a new booking.
14. **Shareable tracking link** for the receiver.

**Medium value, worth planning**

15. **Saved table views** (ops first).
16. **Bulk actions** with a bottom action bar.
17. **Mobile** (D14: desktop only for now): nothing designed mobile-first, but every screen must stay usable on a phone (no sideways scroll, tap targets at least 36px). Revisit after Phase 2.
18. **Accessibility pass**: 12px floor, AA contrast for muted text (the current `oklch(0.556 0 0)` on `slate-50` is borderline), visible focus rings in blue, keyboard reachability of every row action, `aria-live` for rate results.

---

## 9. Copy and naming

- **Sentence case everywhere**: "New shipment", "Top up wallet", "Book shipment". Decide once, apply everywhere (nav, buttons, titles).
- Page titles equal nav labels.
- Buttons say the outcome: "Pay ₹4,200 and book" beats "Submit"; "Continue" beats "Save & Next".
- Empty states say what the place is for and how to fill it, in the user's words.
- Statuses written for the customer: "Waiting for your documents" rather than "Documents pending" on customer surfaces.
- Keep: no em dashes, short sentences, no vendor names on customer surfaces.

---

## 10. Anti-goals

Things that would make it look premium for a week and generic again after:

- No gradients, glass, glow, blobs, or 3D illustrations.
- No colour on surfaces for decoration (no blue sidebar, no tinted cards).
- No more than one accent hue. Gold is a spice.
- No new icon-in-a-square bullet lists.
- No animations longer than 250ms, no bouncing, no confetti except one real milestone (first booking).
- Do not add cards to fix hierarchy. Add space and size.
- Do not shrink text to make things fit.

---

## 11. Roadmap

Each phase ships on its own and leaves the app consistent. Help docs and changelog updates ship with every user-visible change (see `AGENTS.md`).

**Phase 1. Foundations (about 1 week)**
- Tokens: colour (5.1), status tones (5.2), type scale and Inter features (5.3), radius and elevation (5.4), button and input sizes (5.5).
- Replace hardcoded `slate-*`, `bg-white`, 9-11px text.
- `PageHeader`, `PageContainer`, `StatusPill`, `EmptyState`, `Section`, `Num`/`Money`, `Kbd`.
- Toaster position and tones. Clerk appearance variables.
- Expect: the whole app looks noticeably more "ours" with no layout changes.

**Phase 2. Customer key screens (about 2 weeks)**
- Dashboard (7.1), Rates and results (7.2), Booking wizard summary rail and success screen (7.3), Shipments list tabs and progress (7.4), Shipment detail hero (7.5), Tracking (7.6), Wallet (7.7), Sign-in (7.8).

**Phase 3. Ease of use (about 1 to 2 weeks)**
- Global search and command palette, keyboard shortcuts and cheat sheet, copy buttons, remembered choices, URL filters, Undo toasts, re-book, contextual help sheet.

**Phase 4. Ops pass and polish**
- Arena overview queue, bookings triage, saved views, money styling on invoices.
- Logo SVG, favicon, motion pass, accessibility audit, dark mode switch-on if wanted (D4).

**Rollout (D15)**
- The new look ships behind a feature flag (env switch for a global default plus a per-org allowlist), the same way rewards uses `REWARDS_*` flags. Tokens can be scoped under a `.theme-v2` class on the app shell, so old and new look coexist without forking components.
- Turn it on for Arena staff first, then a handful of friendly customer accounts, collect feedback, then switch everyone and delete the old tokens.

**How we check it worked**
- The "squint test": blur a screenshot; you should still see the one hero element and the primary button.
- Count per page: one `h1`, one primary button, one hero number.
- 5 customers: "what would you do next on this screen?" Time to answer should drop.
- Booking funnel: time from rate result to paid booking.

---

## 12. Sources

- Shiprocket, [Product highlights from August 2026](https://www.shiprocket.in/blog/product-highlights-from-august-2026/) (dashboard rebuilt around seller questions)
- Shiprocket, [A trip to the all-new Shiprocket panel](https://www.shiprocket.in/blog/product-update-all-new-shiprocket-panel/)
- Shiprocket, [Journey from old UI to new UI](https://acme.shiprocket.com/journey-of-shiprocket-from-an-old-user-interface-to-new-user-interface-and-experience/)
- Shiprocket, [Product highlights from October 2025](https://shiprocket.in/blog/product-highlights-from-october-2025/) (Copilot)
- Flexport UX, [The Flexport Dashboard 2.0](https://medium.com/flexport-ux/the-flexport-dashboard-2-0-2524f8e92245)
- Flexport, [Platform updates and personalised dashboard](https://www.flexport.com/blog/platform-updates-put-more-control-in-users-hands-and-create-a-personalized/)
- Easyship, [Shippo vs Easyship](https://www.easyship.com/shippo-vs-easyship) (cheapest, fastest, best value)
- AfterShip, [Easyship vs ShipStation vs Shippo](https://www.aftership.com/blog/easyship-vs-shipstation-vs-shippo)
- G2, [Easyship vs Shippo](https://g2.com/compare/easyship-vs-shippo-shippo)
- Linear, [How we redesigned the Linear UI](https://linear.app/now/how-we-redesigned-the-linear-ui)
- Linear, [Behind the latest design refresh](https://linear.app/now/behind-the-latest-design-refresh)
- Linear, [UI refresh changelog, March 2026](https://linear.app/changelog/2026-03-12-ui-refresh)
- 925 Studios, [Stripe dashboard design breakdown](https://www.925studios.co/blog/stripe-dashboard-design-breakdown)
- AdminLTE, [25 best dashboard design examples for 2026](https://adminlte.io/blog/25-best-dashboard-design-examples-for-2026-real-products-principles/)
- 925 Studios, [Mercury design breakdown](https://www.925studios.co/blog/mercury-design-breakdown)
- GeekyAnts, [Why everything your AI builds looks the same](https://geekyants.com/blog/why-everything-your-ai-builds-looks-the-same)
- DEV, [How to fix the AI-generated look in your frontend](https://dev.to/alanwest/how-to-fix-the-ai-generated-look-in-your-frontend-1ahh)
- UX Collective, [AI design isn't ugly, it's fluent, and that's the problem](https://uxdesign.cc/ai-design-isnt-ugly-it-s-fluent-and-that-s-the-problem-131b2f4eb78c)
- Superhuman, [How to build a remarkable command palette](https://blog.superhuman.com/how-to-build-a-remarkable-command-palette/)
- SaaSFrame, [Command palette and search modal UX examples](https://www.saasframe.io/md/blog/saas-search-modal-ux-examples)

---

## 13. Log

Append entries; newest at the bottom.

### 2026-12-25: first audit

- Read theme (`app/globals.css`), root and group layouts, sidebar (`components/dashboard/AppSideBar.tsx`), `StatCard`, `SectionHeading`, tenant dashboard, arena overview, shipment detail, booking wizard and progress steps, rate result card, shipments columns, tracking view, button.
- Measured class usage across 472 `.tsx` files (numbers in section 2).
- Screenshotted `/sign-in` (only public page; others need a Clerk session, reviewed from code).
- Sampled logo colours from `public/arena_mark.png`.
- Researched Shiprocket, Flexport, Easyship, Shippo, Linear, Stripe, Mercury, AI-sameness write-ups, command palette conventions.
- Decisions D1 to D4 taken with the user.
- Next: start Phase 1 tokens on a branch; review in the browser with a logged-in session and capture before and after screenshots per key screen into `docs/samples/ui/`.

### 2026-12-25: second round of decisions

- Three MCQ rounds with the user; decisions D5 to D15 added to section 0.
- Notable deviations from the first draft: rate results keep today's cards grid (not rows); route visual dropped from signatures; mobile is desktop-only for now; rollout is behind a feature flag rather than customer sessions first.
- Sections 5.3, 7.2, 8 and 11 updated to match.

### 2026-12-25: Phase 1 foundations built (branch `ui/phase-1-foundations`)

Everything is behind the flag. With `UI_V2` unset the app looks as it did, give or take near-identical token swaps.

**Turn it on:** `UI_V2=orgs` and `UI_V2_ORGS=<ARENA_ORG_ID>` to see it on the ops console, add customer Clerk org ids to widen it, or `UI_V2=all` for everyone. Restart the server after changing env.

Built:
- Flag: `lib/ui/themeFlag.ts` (`UI_V2`, `UI_V2_ORGS`, Clerk org ids), tested in `utils/uiThemeFlag.server-test.ts`. Both shells put `theme-v2` on `<main>`.
- Tokens (`app/globals.css`): the v2 palette from 5.1, light and dark, scoped to `:root:has(.theme-v2)` so portalled dialogs, popovers and toasts follow. New tokens `canvas`, `subtle-foreground`, `border-strong`, `primary-soft`, `gold`, `tone-*`, `shadow-raised`, `shadow-overlay`, with values in the current look that match what they replaced. A `v2:` variant for the few things a token cannot express.
- Type: Geist replaces Inter under the flag (D5). The scale from 5.3 exists as `text-display`, `text-title`, `text-lead`, `text-heading`, `text-body`, `text-label`, `text-meta`, and `cn()` knows them (without that, tailwind-merge read `text-label` as a colour and dropped it).
- Radius 8px base under the flag. Cards get a hairline plus a soft raised shadow on the tinted canvas. Table headers go muted over a stronger rule; selected rows go blue-soft.
- Status tones (5.2): `lib/ui/tone.ts`. Shipment, invoice, payment-collection and notice statuses each carry a tone and collapse to it under the flag, everywhere, without touching call sites. `SHIPMENT_JOURNEY_STEP` in `utils/statusConfigColors.ts` maps statuses to the 5-step bar.
- Sidebar active item blue-soft under the flag; hover stays neutral.
- Toaster: plain cards, bottom right, tone on the icon only, under the flag (`components/ui/ui-v2-marker.tsx` tells the root Toaster).
- Hardcoded `slate-*`, `bg-white` and dead `dark:slate-*` classes moved onto tokens (21 files plus 4 config files).
- Shared components ready for Phase 2: `PageHeader`, `PageContainer`, `EmptyState` (`components/layout/`), `StatusPill`, `Money`/`Num`, `Kbd` (`components/ui/`). `Kbd` already serves the rate calculator's cheat sheet.

Moved to Phase 2, on purpose:
- **Button and input sizes (5.5) and the 12px text floor (5.3).** 105 skeletons copy button heights and many copy small-text line heights. Changing sizes globally would make content jump when it loads, which `AGENTS.md` forbids. Each screen gets its sizes and its skeleton changed together in Phase 2.
- **Clerk sign-in styling.** Sign-in happens before we know the org, so it cannot follow a per-org flag. It goes with the sign-in rework (7.8).
- **Adopting `PageHeader`, `EmptyState`, `StatusPill` on pages.** These change layouts, so they land screen by screen.

Not done: help docs and changelog. Nothing changes for any user until the flag is on; add a "New look" changelog entry when it is switched on for customers.

Checked: `tsc` clean, 62 server and 874 unit tests pass, Tailwind build emits every new utility. Real pages need a logged-in session to screenshot; a test page built from the compiled CSS and the app's own class strings rendered correctly in both looks.

### 2026-12-26: Phase 2 slice A built (dashboard, sidebar, shipments list, shipment detail)

All behind the flag; with it off every page is the old one. Not committed.

- **Sidebar (D7):** a Book shipment button above the sections for customers (the Book item leaves the list), with a tooltip when the rail is collapsed. Group labels drop the small caps.
- **Dashboard (7.1, D8):** `app/(tenant)/_dashboard/`. Greeting header with Add money and Book shipment. "Needs you" first (drafts, documents pending, customs or hold, money owed at the hub, low wallet, expiring documents, BA application), then "On the way" with the journey bar, a glance card (balance, delivered this month, all shipments, reward points), wallet activity, recent quotes, recent bookings. Data in `lib/dashboard/tenantOverview.ts` (`getNeedsYouShipments`, `getOnTheWayShipments`, `getOwnBookingDraft`).
- **Shipments list (7.4):** stat cards become four view tabs with counts (Needs you, On the way, Delivered, All), each a link setting `?status=` so the toolbar's Status filter agrees (`components/shipments/ShipmentViewTabs.tsx`). Status column is a dot, label and 5-step bar (D11). Small text in the table goes to 12px with skeleton lines to match. `/` focuses search. The page keeps 24px side padding because the table fills 1440px exactly.
- **Shipment detail (7.5):** a raised "Current status" card between the shipment number and the route: status, what it means, what happens next (warning tone when the customer has to act), tracking number, and the journey rail in Arena blue. The old Status section hides under the flag. Downloads stay top right.
- **Loading:** each loading file renders both skeletons and CSS shows one (`v2:hidden` / `hidden v2:block`), because a loading file cannot ask which org is signed in without delaying itself. Every new skeleton matches its loaded block height for height.

Checked: `tsc` clean, 62 server and 874 unit tests pass, screenshots of all four screens on a customer account.

Found on the way, not fixed (pre-existing):
- The dashboard's Recent quotes expiry tooltip causes a hydration mismatch in dev.
- Shipment History notes can name a vendor ("Courier order cancelled with Delipack"), which breaks carrierBranding.md. (The "Delipack Express" on Recent quotes turned out to be the quote's client name, not a carrier.)
- Recent bookings shows "Pending assignment" for tracking even when a courier AWB is on file.

### 2026-12-26: Phase 2 slice B built (rates, booking wizard) and the dashboard reworked

The user found slice A's dashboard fragmented ("things and cards are here and there") and asked for slice B first, then a dashboard fix. All behind the flag, not committed.

**Rates (7.2, D9):**
- Title matches the nav ("International rates", "Domestic rates") on all four calculators and their loading replicas (`components/rate-calculator/RatesPageHeader.tsx`). Form section labels go sentence case through `formLayout.ts`, so form and skeleton change together.
- The stats box, brand filter box and toolbar become one quiet row: "15 rates · from ₹3,226 · fastest 4 days" beside sort, view and compare, carrier chips under it with no box.
- New card (`RateResultCardV2.tsx`): price is the largest text with "incl. GST", transit as days plus an estimated date, Cheapest and Fastest as neutral tags, the breakdown and "Create quote" in one footer. One card is **Best value** (`lib/rates/bestValue.ts`, tested): each day slower than the fastest rate counts as 3% of the price and the lowest adjusted price wins. It gets the blue ring and the gold star, and leads the grid under the default sort. Results skeleton matches the card rows.
- No "Book" button on rate cards yet: the wizard cannot take a picked rate as a starting point, so a Book button would drop the customer at step 1. Worth doing with prefill (7.3).

**Booking wizard (7.3, D10):**
- Step card plus a sticky "Your booking" rail (`components/booking/BookingRailV2.tsx`) in place of the dots stepper. Each finished step shows a one-line summary (Sender "Central Delhi, 110001", Items "2 boxes, 10 kg", Rates with the white-labelled service name) and can be clicked to go back; never forward, since each step validates on Continue (`goToStep` in `useBookingWizard`). The foot of the rail shows the amount to pay from the wizard's live checkout (the object the Review step renders), so a coupon, reward points or door pickup show there as lines and change the total as soon as they are applied.
- "Previous" and "Save & Next" read "Back" and "Continue"; the heading says progress saves on every step. Switched by CSS, not the JS flag, because the wizard renders on the server and a JS switch would paint the old stepper first.
- Only step 1 was screenshotted: Continue saves a booking draft, and the local database is live. The success screen redesign is not done.
- The rail is sticky (pins 24px from the top while the step scrolls, capped at the window height). That needed a shell change under the flag: the content wrapper in `app/(tenant)/layout.tsx` was `overflow-auto` but never scrolled (the document does), which silently disables `position: sticky` for everything inside it, so in the new look it clips sideways overflow instead.

**Dashboard, second version:** one column instead of two columns of mixed cards, and no shipment listed twice. Order: greeting, one summary strip (balance, on the way, delivered this month with all-time count, reward points), Needs you, On the way as a table (shipment, route, status with journey bar, updated), wallet activity, then quotes for Business Associates. Recent bookings is dropped from the new look; the shipments page has it. Fixed on the way: the new layout had no TooltipProvider, so wallet activity labels rendered as nothing.

Checked: `tsc` clean, 62 server and 879 unit tests pass (5 new for Best value), screenshots of the rates results (international and domestic), results skeleton, wizard step 1 and the new dashboard.

### 2026-12-26: Phase 2 slice C built (tracking, wallet, sign-in)

**Tracking (7.6):** `components/tracking/TrackResultV2.tsx`, shown beside the current cards and switched by CSS, for both /track and the ops copy. The hero card says where the shipment is as one sentence (latest event, place, exact IST time, "Updated 2h ago"), with the five-segment journey bar in Arena blue (warning tone after an exception, a return or a failed attempt) and the facts under it (shipment, route on two columns, destination, shipped, weight, pieces, legs). The stage name only shows above the sentence when the carrier's wording differs, so an internal "Booked" event does not read twice. Tracking history is grouped by day ("Tue 22 Dec", year only when not this year), times pinned to India, a time column, a spine, and only the newest event highlighted. A larger search box (44px), a calm "What you can track" panel instead of the dashed icon, and a plain error panel with what to check. Search is read only: `trackShipmentAction` asks the carrier and writes nothing.

**Wallet (7.7):** page header, the balance in the display size with paise and "Add money" beside it, and quick add chips (₹1,000, ₹2,500, ₹5,000) that open the top-up modal on that amount. The ledger is a table: date and IST time, what it was (with the shipment number linked), the amount (credits green with a plus, debits a minus, failed or reversed struck through, pending muted) and the running balance after it. `getWalletTransactionsAction` now also returns the shipment number. "Recharge" reads "Add money" in the new look.

**Sign-in (7.8):** signed-out screens follow the new look only when `UI_V2=all`, because there is no org to check against the list yet (pinned in `utils/uiThemeFlag.server-test.ts`). The icon-bullet list is replaced by one display-size line and a cropped preview of the tracking card, built from the same pieces as the real screen, on a faint blue canvas. Workspace setup keeps its steps, with the current one in Arena blue.

Fixed on the way:
- The Clerk appearance classes never applied: Clerk's styles are unlayered and beat Tailwind's utilities layer, so the second logo still showed in the card. They now carry the important modifier; in the new look the button is a flat fill.
- The wallet loading state failed its server render whenever rewards were on (the inert Wallet / Rewards switch handed a function to the client Tabs), so the page fell back to client rendering.

### 2026-12-26: follow-ups to slice C (share link, invoices, help centre)

**Sign-in preview:** the card used to hang off the panel's right edge at an offset from the text, which read as a mistake. It now sits on the headline's left edge, inside the panel.

**Receiver tracking link (not behind the look flag):** a public page at `/t/ARN...-<signature>` (`app/t/[code]`), always in the new look, with no login. The signature is an HMAC of the shipment number under `TRACKING_SHARE_SECRET` (`lib/tracking/shareLink.ts`), so a shipment number alone opens nothing; no schema change, and changing the secret retires every link. Without the secret the feature is off. The page goes through the customer's own tracking path (vendor names already masked) and then drops the service name, the vendor and the text of our own status notes, plus draft and payment steps (`lib/tracking/publicTrack.ts`). No prices, names, addresses or phone numbers are ever in the result. Answers are held for five minutes per instance. Not indexed, no referrer. `proxy.ts` lists `/t/` as public, and Arena staff opening a link are not bounced to the ops console. Pinned in `utils/trackShareLink.server-test.ts`.

**Track and Copy tracking link** sit under the tracking number on the shipment page in both looks (`components/shipments/TrackingActions.tsx`, with inert copies in the skeletons). `/track?q=ARN...` opens the tracker already searched, on the tenant and ops pages.

**Invoices (website only, not the PDF):** page header, the four tiles become one summary strip (outstanding in the warning tone and overdue in the danger tone when above zero), status as dot and label, document type as plain text, the selected type in Arena blue. Empty cells say "None" instead of an em dash.

**Help centre:** the six category cards become one raised surface split by hairlines; articles read as docs, with a larger title, the summary in the lead size, body text in near-black at 15px with more line height, step numbers in Arena blue, and callouts, tables and FAQs on the tone tokens. What's new entries share one surface, with "New" in Arena blue. Fixed on the way: changelog bodies were printed raw on the help home and What's new, showing `**` marks; they now use the help text renderer.

Help docs: the tracking and shipment page guides and a 2026.12.26 release describe Track and the share link. The share link text appears only when the secret is set.

Not done: a dedicated invoice detail page (the number opens the PDF, as before).

### 2026-12-26: booking success, settings, address book, vault, copy buttons, step help

**Booking success (new look):** the confirmation says what happened ("Booked and paid", or payment due at the hub), shows the shipment number large with a copy button, a strip of route, service and amount, then three plain "What happens next" steps that differ for domestic and international and for door pickup. Book another, Track and View shipment sit at the bottom (`components/booking/BookingSuccessV2.tsx`). The old look keeps its screen.

**Copy buttons (both looks):** an icon-only `CopyIcon` beside shipment numbers (list on hover, shipment page, tracking), tracking numbers, the first-mile tracking number and invoice numbers.

**Step help (both looks):** a small "?" beside the steps that need a decision opens that one guide in a side sheet without leaving the form (`components/help/HelpHint.tsx`, loaded by `getHelpArticleAction`, filtered by the reader's audience): documents, weight, customs category, door pickup, prices. The help sheets were stuck at 24rem because shadcn's own `data-[side=right]:sm:max-w-sm` beat `sm:max-w-lg`; both sheets now use the same variant and open at 36rem, so help tables fit.

**Settings, address book, document vault:** settings sections are a label column beside one raised group, as in Stripe; the address book gains search (both looks), filter chips and a quiet list per type; the vault uses the type scale, raised document cards, "On file" in the success tone and "Needed" on a missing identity document. The address book loading screen no longer skeletonises its static heading.

**Book straight from a rate:** designed in 7.11, not built. Decided by the user: re-quote at payment with no price hold, always ask when the price changes, ask before replacing an unfinished booking, and build three entry points (rate cards, Book again, Ship to this address). The payment re-quote is built first because it closes the client-trusted price.

Help docs: `using-help` (step "?" and copy) and `address-book` (search) updated, three entries in the 2026.12.26 release. The new confirmation screen is not in the changelog; it goes in with the "New look" entry when the flag reaches customers.

### 2026-12-26: book straight from a rate, built (and the price check at payment)

**Price check at payment (both looks, not behind the flag):** `createShipmentAction` now asks the carrier again at Pay for the exact service chosen (matched on vendor, product name and courier id, never on `productCode`, which has the price inside it), plus the door pickup leg, with the org markup applied on the server (`lib/booking/requote.server.ts`, pure helpers in `lib/booking/priceCheck.ts`). It charges that price. Any difference, up or down, returns `priceCheck` with no charge; Review shows **The price changed** with old and new (`components/booking/PriceChangedPanel.tsx`) and Pay waits until the customer accepts or goes back. A service no longer offered sends them back to Rates (or Pickup) with the reason; a carrier that does not answer in 30 seconds gives "try again in a minute". The Pay button reads "Confirming price and booking…". The international request builder moved to `lib/booking/internationalRequest.ts` so both sides ask the same question.

**Seeds:** `lib/booking/seed.ts` builds the form data; `actions/book/bookingSeed.action.ts` checks ownership and writes the user's one booking draft (opening on Sender); `components/booking/useStartBooking.tsx` runs it and asks before replacing an unfinished booking. Entry points: **Book** on every rate card in both looks (customers only, not Arena staff; primary on the Best value card; a same-height text action in the old look so cards match their skeleton), **Book again** in the shipment page header (static, with an inert copy in `loading.tsx`), **Ship to this address** in the address book menu for delivery and other entries (both looks, also on BA client pages). On the Rates step, `SeedRateNotice` shows "Your rate": preselected if the price held, "Use it at ₹X" if it moved, "pick another" if it is gone. The rail shows "Price on the rate card" until a rate is chosen. The banner says where the booking started; that note is dropped on the first save.

**Fixed on the way:** the client detail page (tenant and ops) passed the whole client record, with its shipments and quotes (Prisma Decimals), to the edit sheet in the browser. It now gets only the fields the form shows (`lib/clients/editFields.ts`). The encrypted Aadhaar was never in it; `utils/db.ts` omits that column everywhere.

Tests: `utils/bookingPriceCheck.test.ts`, `utils/bookingSeed.test.ts`. Help: rates, prices, both booking guides, shipment page and address book updated; three entries in 2026.12.26 (one for arena-admin on the price check).

Not verified live: pressing Book, Book again or Ship to this address writes a draft, and Pay books, so neither was clicked on the live database. The notices and the price panel were checked on a throwaway preview page.

### 2026-12-26: dark mode switched on (new look only)

**How it works:** `next-themes` in the root layout (`attribute="class"`, default **light**, system allowed, no transition on change) puts `dark` on `<html>`. In `app/globals.css` the `dark:` variant and both dark token blocks now need `:root.dark:has(.theme-v2)`, so the current look stays light whatever is stored. The variant is wrapped in `:where()` so it adds no weight: a `v2:` class beside an older `dark:` class still wins. `color-scheme: dark` makes native controls and scrollbars follow.

**Switch:** `components/dashboard/ThemeMenu.tsx`, a **Theme** submenu in the account menu at the bottom of the sidebar (Light, Dark, Match my device), hidden while the current look is on. Stored per browser in localStorage. Toasts follow it only under the new look.

**Colours:** about 120 hardcoded light-only palette classes in 41 files (warning boxes, wallet and ledger status chips, notification bubbles, KYC upload, domestic rate notices, admin wallet screens) gained `dark:` partners: tint 50 to 950/40, text 700 to 400, border 200 to 900. The unread badge on the bell now flips its text in dark.

**Help:** "Light or dark" in `using-help` and a "Dark mode" entry in 2026.12.26, both shown only when `UI_V2=all` (`uiV2ForEveryone()` in `lib/ui/themeFlag.ts`), since a guide cannot tell which look the reader is on.

Checked in dark on the live server, read-only: dashboard, shipments, shipment page, booking review, international rates, wallet, invoices, settings, document vault, help, and the Theme menu (switching back to Light works at once). Not checked: the ops console screens, PDFs (they stay white by design) and Clerk's own sign-in pages, which sit outside the shell and stay light.

### 2026-12-26: dark mode switched off, kept for later

At the user's request, dark mode stays in the code but cannot be turned on. `forcedTheme="light"` on the ThemeProvider in `app/layout.tsx` keeps every page light, even in a browser that stored "dark". The Theme submenu is unmounted from the account menu (`ThemeMenu.tsx` kept). The help section and the What's new entry are removed, along with `uiV2ForEveryone()`. The dark tokens, the scoped `dark:` variant and the `dark:` colour partners stay. To switch on: drop `forcedTheme`, put `<ThemeMenu />` back under Profile in `AppSideBar.tsx`, and add the help and changelog copy back.

### 2026-12-26: sign-in card plays the journey

At the user's request the "In transit" card on sign-in and sign-up now moves by itself: `components/auth/ShipmentPreview.tsx`, one new event every 2.8 seconds from booking to delivery, then a 0.5 second fade and round again. The old line clears before the new one appears, history rows slide down, and the stage bar fills from the left. This is a deliberate exception to 5.7 and the 250ms rule in section 10, for this one decorative card. It is CSS transitions only (no `motion` download on the sign-in page), keeps a fixed size, pauses under the pointer and off screen, and stays still on "In transit" for people with reduced motion. `StageBarV2` gained the left-to-right fill; a finished tracking result still draws filled at once.

No help or What's new entry: signed-out decoration, nothing to do differently.

### 2026-12-26: ops console in the new look, security fixes, toasts, motion

**Ops console (new look):** the Overview opens on **Waiting on us** (`app/(arena)/arena-dashboard/_overview/v2.tsx`, rules in `lib/ops/queue.ts`, data in `lib/ops/queue.server.ts`): bookings whose next move is ours, late first, red only when late. Late after: Booked 4h, Processing 24h, Documents pending 48h, Customs hold 24h, On hold 24h. These hours were chosen while building and need the user's yes. Status is a journey picker (`StatusFlowPicker`), Cancelled asks first. Stat tiles become one strip with hairlines (`.stat-strip` in `globals.css`), wallet and rewards tabs are underlined with a sliding marker (`components/ui/tab-indicator.tsx`), and titles, section headings, tables and the 12px floor follow the plan on every ops page. The current look keeps its screens.

**Security, fixed:** a signed-in customer could change the live domestic rate sheet, publish or edit system notices, and write KYC documents into another organisation's vault; all three now check who is asking. Quote emails take the PDF from our record, not the browser, and are rate limited. File links are accepted only from our uploader. The quote expiry cron refuses to run without its secret. Pages cannot be framed by other sites. `utils/serverActionGuards.server-test.ts` fails if a new server action has no caller check.

**Toasts:** added where an action was silent: internal notes, contact and export details, top-up, coupons and points, KYC and booking uploads, client add and export, workspace created, bulk invoice ZIP, starting a booking from a rate, a booking that fails, booking progress that could not be saved, rate sheet upload (was a browser alert).

**Motion (new look):** page and row ease-in, button press, short staggered list, sliding tab marker, wallet balance counts to its new value (both looks), badge and copy tick pop. All off under reduced motion.

**Fixed on the way:** four dead Overview links and three redirects to a missing `/dashboard`; Prisma Decimals no longer cross into the bookings tables; dates that followed the server's clock now follow India time, as does "this month".

### 2026-12-26: the new look is on for everyone

Approved by the user. `UI_V2` and `UI_V2_ORGS` are gone from the code and `env.example`; no setting is needed. `uiV2Enabled()` in `lib/ui/themeFlag.ts` returns true, and changing that one line brings the old look back. The old look's code is still there and can be removed later. Earlier notes above that mention the flag are history. Help and What's new now describe the new look.

### Open questions for later
- Do Business Associates want their own branding on quotes and tracking links (white-label)? This would change how much Arena blue shows on shared pages.
- Real user sessions: can we watch 3 to 5 customers book a shipment before Phase 2 to confirm the dashboard "Needs you" priorities?
