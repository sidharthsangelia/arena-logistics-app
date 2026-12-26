/**
 * lib/rewards/campaigns.ts
 *
 * Campaigns (rewardsSystem.md section 12.5): a time-boxed multiplier on the
 * earn rate, with an optional banner. And the wallet top-up bonus maths
 * (section 12.4), which is just as small.
 *
 * PURE MODULE, browser safe. The booking form estimates with the same rules
 * the booking transaction applies.
 */

import { REWARDS_BOUNDS, type TopUpConfig } from "./config";

export type CampaignAudience = "ALL" | "STANDARD" | "BA";

/** A campaign as the server hands it to the booking form and the Rewards tab. */
export interface CampaignOffer {
  id: string;
  name: string;
  bannerText: string | null;
  showBanner: boolean;
  multiplier: number;
  audience: CampaignAudience;
  prepaidOnly: boolean;
  tiers: string[];
  startsAt: string;
  endsAt: string;
  maxShipmentsPerOrg: number | null;
}

export interface CampaignFacts {
  isBusinessAssociate: boolean;
  payAtHub: boolean;
  /** The tier the org earns in now, or null while tiers are off. */
  tierKey: string | null;
  now: Date;
}

/** Live and meant for this org. The per-org shipment cap is the server's to count. */
export function campaignApplies(c: CampaignOffer, f: CampaignFacts): boolean {
  const t = f.now.getTime();
  if (t < new Date(c.startsAt).getTime() || t >= new Date(c.endsAt).getTime()) return false;
  if (c.audience === "BA" && !f.isBusinessAssociate) return false;
  if (c.audience === "STANDARD" && f.isBusinessAssociate) return false;
  if (c.prepaidOnly && f.payAtHub) return false;
  if (c.tiers.length > 0 && (!f.tierKey || !c.tiers.includes(f.tierKey))) return false;
  return Number.isFinite(c.multiplier) && c.multiplier > 1;
}

/**
 * Of the campaigns that apply, the one with the highest multiplier (section
 * 12.5: overlapping campaigns do not stack). `overlapping` tells the caller to
 * leave a breadcrumb.
 */
export function bestCampaign(
  list: CampaignOffer[],
  f: CampaignFacts,
): { campaign: CampaignOffer | null; overlapping: boolean } {
  const live = list.filter((c) => campaignApplies(c, f)).sort((a, b) => b.multiplier - a.multiplier);
  return { campaign: live[0] ?? null, overlapping: live.length > 1 };
}

/** "2x points" or "1.5x points". */
export function multiplierLabel(m: number): string {
  return `${Number(m.toFixed(2))}x points`;
}

// ---------------------------------------------------------------------------
// Admin form
// ---------------------------------------------------------------------------

export interface CampaignFormInput {
  name: string;
  bannerText: string;
  showBanner: boolean;
  multiplier: string;
  audience: CampaignAudience;
  prepaidOnly: boolean;
  tiers: string[];
  /** "YYYY-MM-DD", IST days, inclusive. */
  startsOn: string;
  endsOn: string;
  maxShipmentsPerOrg: string;
}

export const EMPTY_CAMPAIGN_FORM: CampaignFormInput = {
  name: "",
  bannerText: "",
  showBanner: true,
  multiplier: "2",
  audience: "ALL",
  prepaidOnly: false,
  tiers: [],
  startsOn: "",
  endsOn: "",
  maxShipmentsPerOrg: "",
};

export interface CampaignDraft {
  name: string;
  bannerText: string | null;
  showBanner: boolean;
  multiplier: number;
  audience: CampaignAudience;
  prepaidOnly: boolean;
  tiers: string[];
  startsAt: Date;
  endsAt: Date;
  maxShipmentsPerOrg: number | null;
}

const IST_MS = (5 * 60 + 30) * 60_000;

/** Midnight IST at the start of a "YYYY-MM-DD" day, as an instant. */
function istStart(day: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const d = new Date(`${day}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? null : new Date(d.getTime() - IST_MS);
}

/** The IST day of an instant, "YYYY-MM-DD", for filling the form back in. */
export function istDayOf(iso: string | Date): string {
  const d = new Date(new Date(iso).getTime() + IST_MS);
  return d.toISOString().slice(0, 10);
}

/** The last IST day a campaign runs, for copy ("until 31 Oct"). */
export function lastDayOf(endsAt: string | Date): string {
  return istDayOf(new Date(new Date(endsAt).getTime() - 1));
}

export function parseCampaignForm(
  f: CampaignFormInput,
  validTiers: string[],
): { ok: true; draft: CampaignDraft } | { ok: false; errors: Record<string, string> } {
  const e: Record<string, string> = {};
  const name = f.name.trim();
  if (name.length < 3 || name.length > 60) e.name = "3 to 60 characters.";
  const bannerText = f.bannerText.trim();
  if (bannerText.length > 140) e.bannerText = "At most 140 characters.";
  if (f.showBanner && !bannerText) e.bannerText = "Write the banner, or turn the banner off.";

  const [lo, hi] = REWARDS_BOUNDS.campaignMultiplier;
  const multiplier = Number(f.multiplier);
  if (!Number.isFinite(multiplier) || multiplier < lo || multiplier > hi) e.multiplier = `Between ${lo} and ${hi}.`;

  const startsAt = istStart(f.startsOn);
  const endDay = istStart(f.endsOn);
  if (!startsAt) e.startsOn = "Pick a start date.";
  if (!endDay) e.endsOn = "Pick an end date.";
  // Inclusive of the last day: it ends at midnight after it.
  const endsAt = endDay ? new Date(endDay.getTime() + 86_400_000) : null;
  if (startsAt && endsAt && endsAt <= startsAt) e.endsOn = "Ends on or after the start date.";
  if (startsAt && endsAt && endsAt.getTime() - startsAt.getTime() > 120 * 86_400_000) e.endsOn = "At most 120 days.";

  let maxShipmentsPerOrg: number | null = null;
  if (f.maxShipmentsPerOrg.trim()) {
    const n = Number(f.maxShipmentsPerOrg);
    if (!Number.isInteger(n) || n < 1 || n > 10000) e.maxShipmentsPerOrg = "A whole number from 1, or leave it empty.";
    else maxShipmentsPerOrg = n;
  }

  const tiers = [...new Set(f.tiers)];
  if (tiers.some((t) => !validTiers.includes(t))) e.tiers = "One of those tiers no longer exists.";

  if (Object.keys(e).length > 0) return { ok: false, errors: e };
  return {
    ok: true,
    draft: {
      name,
      bannerText: bannerText || null,
      showBanner: f.showBanner,
      multiplier: Math.round(multiplier * 100) / 100,
      audience: f.audience,
      prepaidOnly: f.prepaidOnly,
      tiers,
      startsAt: startsAt!,
      endsAt: endsAt!,
      maxShipmentsPerOrg,
    },
  };
}

export type CampaignState = "SCHEDULED" | "LIVE" | "ENDED" | "PAUSED";

export function campaignState(c: { isActive: boolean; startsAt: Date | string; endsAt: Date | string }, now: Date): CampaignState {
  if (now.getTime() >= new Date(c.endsAt).getTime()) return "ENDED";
  if (!c.isActive) return "PAUSED";
  if (now.getTime() < new Date(c.startsAt).getTime()) return "SCHEDULED";
  return "LIVE";
}

// ---------------------------------------------------------------------------
// Wallet top-up bonus (section 12.4)
// ---------------------------------------------------------------------------

/**
 * Points a top-up earns: the highest slab reached, as a percent of the amount,
 * capped per top-up and by what is left of the month's allowance. 0 below the
 * first slab.
 */
export function topUpBonusFor(amount: number, cfg: TopUpConfig, alreadyThisMonth: number): number {
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  let pct = 0;
  for (const slab of cfg.slabs) if (amount >= slab.minAmount) pct = slab.pct;
  if (pct <= 0) return 0;
  const raw = Math.floor((amount * pct) / 100);
  const monthLeft = Math.max(0, cfg.maxPerMonth - Math.max(0, alreadyThisMonth));
  return Math.max(0, Math.min(raw, cfg.maxPerTopUp, monthLeft));
}
