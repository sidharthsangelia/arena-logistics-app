"use client";

/**
 * Create or edit a coupon (rewardsSystem.md sections 9 and 17).
 *
 * Saving runs through Clerk's useReverification: if the admin has not
 * verified in the last 10 minutes, Clerk shows its own prompt and the save
 * retries on its own once they have. The bounds the server enforces
 * (lib/rewards/coupons.ts validateCouponDraft) are shown inline here too.
 */

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useReverification } from "@clerk/nextjs";
import { isReverificationCancelledError } from "@clerk/nextjs/errors";
import { Loader2, Lock } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { createCouponAction, updateCouponAction } from "@/actions/rewards/adminCoupons.action";
import { REWARDS_CONFIG } from "@/lib/rewards/config";
import type { CouponFormInput } from "@/lib/rewards/coupons";


const KINDS = [
  { value: "PUBLIC", label: "Public code", hint: "Anyone eligible can type it." },
  { value: "ASSIGNED", label: "For chosen accounts", hint: "Shows as a one-tap offer for the accounts you pick." },
  { value: "AUTO", label: "Auto-applied", hint: "No code. Applied for every eligible account, removable." },
] as const;

function Field({
  id,
  label,
  error,
  hint,
  children,
}: {
  id: string;
  label: string;
  error?: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error ? (
        <p className="text-xs text-destructive">{error}</p>
      ) : hint ? (
        <p className="text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}

export function CouponForm({
  couponId,
  initial,
  locked = false,
}: {
  /** Set when editing. */
  couponId?: string;
  initial: CouponFormInput;
  /** Bookings have used it: code, kind and effect cannot change. */
  locked?: boolean;
}) {
  const router = useRouter();
  const [v, setV] = useState<CouponFormInput>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, startSave] = useTransition();

  const create = useReverification(createCouponAction);
  const update = useReverification(updateCouponAction);

  const set = <K extends keyof CouponFormInput>(key: K, value: CouponFormInput[K]) => {
    setV((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => {
      if (!prev[key as string]) return prev;
      const next = { ...prev };
      delete next[key as string];
      return next;
    });
  };

  const save = () => {
    startSave(async () => {
      try {
        const result = couponId ? await update(couponId, v) : await create(v);
        if (!result.ok) {
          setErrors(result.fieldErrors ?? {});
          toast.error(result.message);
          return;
        }
        toast.success(couponId ? "Coupon saved" : "Coupon created");
        router.push(`/arena-dashboard/rewards/coupons/${result.id}`);
        router.refresh();
      } catch (error) {
        if (isReverificationCancelledError(error)) return;
        toast.error("Could not save the coupon. Please try again.");
      }
    });
  };

  const isPercent = v.type === "PERCENT_OFF";

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">The offer</CardTitle>
          <CardDescription>
            What customers see and what it gives.
            {locked && (
              <span className="mt-1 flex items-center gap-1.5 text-amber-700 dark:text-amber-400">
                <Lock className="h-3.5 w-3.5" />
                Bookings have used this coupon, so its code, kind and what it gives are locked.
              </span>
            )}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <Field id="title" label="Name customers see" error={errors.title} hint='For example "Diwali 10% off".'>
            <Input id="title" value={v.title} maxLength={60} onChange={(e) => set("title", e.target.value)} />
          </Field>

          <div className="space-y-2">
            <Label>How customers get it</Label>
            <RadioGroup
              value={v.kind}
              disabled={locked}
              onValueChange={(kind) => set("kind", kind as CouponFormInput["kind"])}
              className="grid gap-2 sm:grid-cols-3"
            >
              {KINDS.map((k) => (
                <label
                  key={k.value}
                  htmlFor={`kind-${k.value}`}
                  className="flex cursor-pointer items-start gap-2 rounded-md border p-3 has-data-[state=checked]:border-primary has-data-[state=checked]:bg-primary/5"
                >
                  <RadioGroupItem id={`kind-${k.value}`} value={k.value} className="mt-0.5" />
                  <span>
                    <span className="block text-sm font-medium">{k.label}</span>
                    <span className="block text-xs text-muted-foreground">{k.hint}</span>
                  </span>
                </label>
              ))}
            </RadioGroup>
          </div>

          {v.kind !== "AUTO" && (
            <Field
              id="code"
              label={v.kind === "PUBLIC" ? "Code" : "Code (optional)"}
              error={errors.code}
              hint="4 to 20 letters and numbers. Not case sensitive."
            >
              <Input
                id="code"
                value={v.code}
                disabled={locked}
                maxLength={20}
                className="font-mono uppercase"
                onChange={(e) => set("code", e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))}
              />
            </Field>
          )}

          <div className="space-y-2">
            <Label>What it gives</Label>
            <RadioGroup
              value={v.type}
              disabled={locked}
              onValueChange={(type) => set("type", type as CouponFormInput["type"])}
              className="flex gap-4"
            >
              <label htmlFor="type-pct" className="flex items-center gap-2 text-sm">
                <RadioGroupItem id="type-pct" value="PERCENT_OFF" />
                Percent off
              </label>
              <label htmlFor="type-bonus" className="flex items-center gap-2 text-sm">
                <RadioGroupItem id="type-bonus" value="BONUS_POINTS" />
                Bonus points
              </label>
            </RadioGroup>
          </div>

          {isPercent ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="percentOff" label="Percent off" error={errors.percentOff} hint={`1 to ${REWARDS_CONFIG.coupons.maxPercentOff}%.`}>
                <Input id="percentOff" inputMode="numeric" disabled={locked} value={v.percentOff} onChange={(e) => set("percentOff", e.target.value)} />
              </Field>
              <Field id="maxDiscountRupees" label="Most off one booking (₹)" error={errors.maxDiscountRupees}>
                <Input id="maxDiscountRupees" inputMode="numeric" disabled={locked} value={v.maxDiscountRupees} onChange={(e) => set("maxDiscountRupees", e.target.value)} />
              </Field>
              <p className="text-xs text-muted-foreground sm:col-span-2">
                Never more than {REWARDS_CONFIG.redeem.maxDiscountShareOfMarkup * 100}% of the markup on a booking, together with
                any points used. Points are trimmed first.
              </p>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="bonusMultiplier" label="Points multiplier" error={errors.bonusMultiplier} hint={`For example 2 for double points. Rate capped at ${REWARDS_CONFIG.campaignMaxPct}%.`}>
                <Input id="bonusMultiplier" inputMode="decimal" disabled={locked} value={v.bonusMultiplier} onChange={(e) => set("bonusMultiplier", e.target.value)} />
              </Field>
              <Field id="bonusFlatPoints" label="Flat bonus points" error={errors.bonusFlatPoints} hint="Added on top. Unlocks with the shipment.">
                <Input id="bonusFlatPoints" inputMode="numeric" disabled={locked} value={v.bonusFlatPoints} onChange={(e) => set("bonusFlatPoints", e.target.value)} />
              </Field>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Who and when</CardTitle>
          <CardDescription>Every rule left empty means no limit. All rules must hold.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field id="audience" label="Accounts">
            <Select value={v.audience} onValueChange={(a) => set("audience", a as CouponFormInput["audience"])}>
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
          <Field id="mode" label="Bookings">
            <Select value={v.mode || "BOTH"} onValueChange={(m) => set("mode", m === "BOTH" ? "" : (m as CouponFormInput["mode"]))}>
              <SelectTrigger id="mode">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="BOTH">International and domestic</SelectItem>
                <SelectItem value="INTERNATIONAL">International only</SelectItem>
                <SelectItem value="DOMESTIC">Domestic only</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field id="countries" label="Destination countries" error={errors.countries} hint="Two-letter codes, comma separated. International only.">
            <Input id="countries" value={v.countries} className="uppercase" onChange={(e) => set("countries", e.target.value)} />
          </Field>
          <Field id="minGrossTotal" label="Minimum booking total (₹)" error={errors.minGrossTotal}>
            <Input id="minGrossTotal" inputMode="numeric" value={v.minGrossTotal} onChange={(e) => set("minGrossTotal", e.target.value)} />
          </Field>
          <Field id="validFrom" label="Starts (IST)">
            <Input id="validFrom" type="date" value={v.validFrom} onChange={(e) => set("validFrom", e.target.value)} />
          </Field>
          <Field id="validTo" label="Ends (IST, end of day)" error={errors.validTo}>
            <Input id="validTo" type="date" value={v.validTo} onChange={(e) => set("validTo", e.target.value)} />
          </Field>
          <Field id="maxRedemptions" label="Total uses, all accounts" error={errors.maxRedemptions}>
            <Input id="maxRedemptions" inputMode="numeric" value={v.maxRedemptions} onChange={(e) => set("maxRedemptions", e.target.value)} />
          </Field>
          <Field id="maxPerOrg" label="Uses per account" error={errors.maxPerOrg}>
            <Input id="maxPerOrg" inputMode="numeric" value={v.maxPerOrg} onChange={(e) => set("maxPerOrg", e.target.value)} />
          </Field>
          <label htmlFor="newOrgsOnly" className="flex items-center gap-2 text-sm">
            <Checkbox id="newOrgsOnly" checked={v.newOrgsOnly} onCheckedChange={(c) => set("newOrgsOnly", c === true)} />
            Only accounts with no delivered shipment yet
          </label>
          <label htmlFor="firstBookingOnly" className="flex items-center gap-2 text-sm">
            <Checkbox id="firstBookingOnly" checked={v.firstBookingOnly} onCheckedChange={(c) => set("firstBookingOnly", c === true)} />
            First booking only
          </label>
        </CardContent>
      </Card>

      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={() => router.back()} disabled={saving}>
          Cancel
        </Button>
        <Button onClick={save} disabled={saving}>
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          {couponId ? "Save changes" : "Create coupon"}
        </Button>
      </div>
    </div>
  );
}
