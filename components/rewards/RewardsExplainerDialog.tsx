"use client";

/**
 * "How rewards work", in plain words. Numbers come from the program config
 * (lib/rewards/config.ts), never typed into the copy, so the dialog cannot
 * drift from what the system pays.
 */

import { HelpCircle } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import type { RewardsRules, RewardsTierCard } from "@/lib/rewards/types";

function rupees(n: number) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(n);
}

export function RewardsExplainerDialog({
  earnPct,
  expiryMonths,
  canRedeem,
  hasCoupons = false,
  rules,
  tier,
}: {
  earnPct: number | null;
  expiryMonths: number | null;
  canRedeem: boolean;
  /** Coupons are switched on in this deployment. */
  hasCoupons?: boolean;
  /** The live numbers. Null while the summary loads; the button still opens. */
  rules: RewardsRules | null;
  /** Null while tiers are switched off. */
  tier: RewardsTierCard | null;
}) {
  const r = rules?.redeem;
  const milestones = (rules?.milestones ?? []).map((m) => `${m.threshold} shipments: ${rupees(m.points)}`).join(", ");

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <HelpCircle className="h-4 w-4" />
          How it works
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>How rewards work</DialogTitle>
          <DialogDescription>1 point is ₹1. Points belong to your organisation.</DialogDescription>
        </DialogHeader>
        <ul className="list-disc space-y-2 pl-5 text-sm text-muted-foreground">
          <li>
            Every shipment you book earns points on its freight
            {earnPct !== null ? `, currently ${Number(earnPct.toFixed(2))}%` : ""}. GST, fuel and other surcharges do not
            earn points.
          </li>
          <li>
            Points are pending until the shipment is delivered. If you pay at the hub, they unlock once it is delivered and
            fully paid. A cancelled shipment earns nothing.
          </li>
          {tier ? (
            <li>
              Your tier sets your rate and how long points last:{" "}
              {tier.ladder.map((t) => `${t.name} ${Number(t.earnPct.toFixed(2))}% for ${t.expiryMonths} months`).join(", ")}. Tiers
              are worked out on the 1st of each month from how much and how regularly you ship, few cancellations and complete
              KYC. Moving up happens at once; moving down only after {tier.graceMonths}{" "}
              {tier.graceMonths === 1 ? "month" : "months in a row"} below.
            </li>
          ) : (
            expiryMonths !== null && <li>Once unlocked, points stay usable for {expiryMonths} months.</li>
          )}
          {rules && (
            <li>
              Bonuses: {rupees(rules.welcomeBonus)} when your first shipment is delivered, {rupees(rules.anniversaryBonus)} on
              your yearly anniversary with us{milestones ? `, and milestone bonuses (${milestones})` : ""}. Welcome and
              anniversary bonuses need your PAN, GSTIN or Aadhaar number on file.
            </li>
          )}
          {canRedeem && r ? (
            <li>
              Use points on the last step of a booking. They can pay up to {r.domestic.capPct}% of a booking within India of{" "}
              {rupees(r.domestic.minTotal)} or more, and {r.international.capPct}% of an international one of{" "}
              {rupees(r.international.minTotal)} or more, once your balance reaches {rupees(r.minPoints)}. Cancel the booking and
              they come back.
            </li>
          ) : (
            <li>Spending points on a booking is coming soon. Your balance keeps growing until then.</li>
          )}
          {hasCoupons && (
            <li>
              Coupons: type a code, or tap an offer made for you, on the last step of a booking. Some offers are applied for
              you and can be removed. One coupon per booking. A coupon comes off first, then any points you use. Bonus point
              coupons add points that unlock with the shipment. Cancel the booking and the coupon can be used again.
            </li>
          )}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
