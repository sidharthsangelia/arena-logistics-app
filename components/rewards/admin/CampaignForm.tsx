"use client";

/**
 * Create or edit a campaign (rewardsSystem.md 12.5 and 17).
 *
 * Saving runs through Clerk's useReverification, like coupons. The bounds the
 * server enforces (lib/rewards/campaigns.ts parseCampaignForm) are checked
 * here as well, so mistakes show before the round trip.
 */

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useReverification } from "@clerk/nextjs";
import { isReverificationCancelledError } from "@clerk/nextjs/errors";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { createCampaignAction, updateCampaignAction } from "@/actions/rewards/adminCampaigns.action";
import { REWARDS_BOUNDS } from "@/lib/rewards/config";
import { parseCampaignForm, type CampaignFormInput } from "@/lib/rewards/campaigns";

import { Field } from "./Field";

export function CampaignForm({
  campaignId,
  initial,
  tiers,
  campaignMaxPct,
}: {
  /** Set when editing. */
  campaignId?: string;
  initial: CampaignFormInput;
  tiers: { key: string; name: string }[];
  campaignMaxPct: number;
}) {
  const router = useRouter();
  const [v, setV] = useState<CampaignFormInput>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, startSave] = useTransition();

  const create = useReverification(createCampaignAction);
  const update = useReverification(updateCampaignAction);

  const set = <K extends keyof CampaignFormInput>(key: K, value: CampaignFormInput[K]) => {
    setV((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => {
      if (!prev[key as string]) return prev;
      const next = { ...prev };
      delete next[key as string];
      return next;
    });
  };

  const toggleTier = (key: string, on: boolean) =>
    set("tiers", on ? [...v.tiers, key] : v.tiers.filter((t) => t !== key));

  const save = () => {
    const local = parseCampaignForm(v, tiers.map((t) => t.key));
    if (!local.ok) {
      setErrors(local.errors);
      toast.error("Check the marked fields.");
      return;
    }
    startSave(async () => {
      try {
        const result = campaignId ? await update(campaignId, v) : await create(v);
        if (!result.ok) {
          setErrors(result.fieldErrors ?? {});
          toast.error(result.message);
          return;
        }
        toast.success(campaignId ? "Campaign saved" : "Campaign created");
        router.push(`/arena-dashboard/rewards/campaigns/${result.id}`);
        router.refresh();
      } catch (error) {
        if (isReverificationCancelledError(error)) return;
        toast.error("Could not save the campaign. Please try again.");
      }
    });
  };

  const [lo, hi] = REWARDS_BOUNDS.campaignMultiplier;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">The offer</CardTitle>
          <CardDescription>
            Multiplies the points a booking earns. The boosted rate is capped at {campaignMaxPct}% of the booking, with any bonus
            coupon included.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field id="name" label="Name customers see" error={errors.name} hint='For example "Double points in December".'>
            <Input id="name" value={v.name} maxLength={60} onChange={(e) => set("name", e.target.value)} />
          </Field>
          <Field id="multiplier" label="Multiplier" error={errors.multiplier} hint={`${lo} to ${hi}. 2 is double points.`}>
            <Input id="multiplier" inputMode="decimal" value={v.multiplier} onChange={(e) => set("multiplier", e.target.value)} />
          </Field>
          <div className="space-y-3 sm:col-span-2">
            <label htmlFor="showBanner" className="flex items-center gap-2 text-sm">
              <Checkbox id="showBanner" checked={v.showBanner} onCheckedChange={(c) => set("showBanner", c === true)} />
              Show this banner on the dashboard and the Rewards tab, instead of the plain name and multiplier
            </label>
            <Field id="bannerText" label="Banner" error={errors.bannerText} hint="At most 140 characters. Never name a carrier.">
              <Input id="bannerText" value={v.bannerText} maxLength={140} disabled={!v.showBanner} onChange={(e) => set("bannerText", e.target.value)} />
            </Field>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Who and when</CardTitle>
          <CardDescription>Dates are IST days and include the last day. At most 120 days.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field id="audience" label="Accounts">
            <Select value={v.audience} onValueChange={(a) => set("audience", a as CampaignFormInput["audience"])}>
              <SelectTrigger id="audience">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All accounts</SelectItem>
                <SelectItem value="STANDARD">Standard accounts only</SelectItem>
                <SelectItem value="BA">Business associates only</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field
            id="maxShipmentsPerOrg"
            label="Boosted bookings per account"
            error={errors.maxShipmentsPerOrg}
            hint="Leave empty for no limit."
          >
            <Input id="maxShipmentsPerOrg" inputMode="numeric" value={v.maxShipmentsPerOrg} onChange={(e) => set("maxShipmentsPerOrg", e.target.value)} />
          </Field>
          <Field id="startsOn" label="First day" error={errors.startsOn}>
            <Input id="startsOn" type="date" value={v.startsOn} onChange={(e) => set("startsOn", e.target.value)} />
          </Field>
          <Field id="endsOn" label="Last day" error={errors.endsOn}>
            <Input id="endsOn" type="date" value={v.endsOn} onChange={(e) => set("endsOn", e.target.value)} />
          </Field>
          <label htmlFor="prepaidOnly" className="flex items-center gap-2 text-sm sm:col-span-2">
            <Checkbox id="prepaidOnly" checked={v.prepaidOnly} onCheckedChange={(c) => set("prepaidOnly", c === true)} />
            Wallet payers only (not pay at hub)
          </label>
          <div className="space-y-2 sm:col-span-2">
            <Label>Tiers</Label>
            <div className="flex flex-wrap gap-4">
              {tiers.map((t) => (
                <label key={t.key} htmlFor={`tier-${t.key}`} className="flex items-center gap-2 text-sm">
                  <Checkbox id={`tier-${t.key}`} checked={v.tiers.includes(t.key)} onCheckedChange={(c) => toggleTier(t.key, c === true)} />
                  {t.name}
                </label>
              ))}
            </div>
            {errors.tiers ? (
              <p className="text-xs text-destructive">{errors.tiers}</p>
            ) : (
              <p className="text-xs text-muted-foreground">Tick none for every tier. While tiers are off, a tier rule matches no one.</p>
            )}
          </div>
        </CardContent>
      </Card>

      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={() => router.back()} disabled={saving}>
          Cancel
        </Button>
        <Button onClick={save} disabled={saving}>
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          {campaignId ? "Save changes" : "Create campaign"}
        </Button>
      </div>
    </div>
  );
}
