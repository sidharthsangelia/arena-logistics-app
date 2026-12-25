"use server";

/**
 * actions/book/bookingContext.action.ts
 *
 * Builds the BookingOrgContext the wizard needs from the active org: BA flag
 * (gates BA-only features), skipPayment (deferred vs up-front payment),
 * markup, and the org's own profile for the "Use my saved profile" sender
 * option. Decimal markup is converted to a plain number so it survives the
 * server → client serialisation into the client-side wizard.
 */

import { getCurrentOrgContext } from "@/actions/book/getOrgs";
import { isOrgAddressComplete } from "@/lib/booking/profile";
import type { BookingOrgContext } from "@/types/booking.types";
import { ShipmentMode } from "@/generated/prisma";
import { rewardsActiveFor, rewardsCouponsActiveFor, rewardsRedemptionActiveFor } from "@/lib/rewards/flags";
import { listOffersForOrg } from "@/lib/rewards/couponLedger";
import { prisma } from "@/utils/db";
import * as Sentry from "@sentry/nextjs";
import { taxTreatmentFor } from "@/lib/invoices/tax/config";
import { getRewardsConfig } from "@/lib/rewards/liveConfig";
import { earnTierFor } from "@/lib/rewards/tiers";
import { campaignForOrg } from "@/lib/rewards/campaignLedger";

export async function getBookingOrgContext(): Promise<BookingOrgContext> {
  const { org } = await getCurrentOrgContext();

  // The points balance, only when this org can spend it, and the coupons it
  // can use without typing a code. Read side by side.
  const active = rewardsActiveFor(org);
  const now = new Date();
  const config = await getRewardsConfig();
  const tier = active ? await earnTierFor(org.id, config, now) : null;

  const [redeem, coupons, campaign] = await Promise.all([
    rewardsRedemptionActiveFor(org)
      ? prisma.rewardAccount
          .findUnique({ where: { orgId: org.id }, select: { availablePoints: true } })
          .then((a) => ({ availablePoints: a?.availablePoints ?? 0 }))
      : null,
    rewardsCouponsActiveFor(org)
      ? listOffersForOrg({ id: org.id, isBusinessAssociate: org.isBusinessAssociate })
          .then((offers) => ({ offers }))
          .catch((error) => {
            Sentry.captureException(error, { level: "warning", tags: { location: "bookingContext.coupons" } });
            return { offers: [] };
          })
      : null,
    active && tier
      ? campaignForOrg(org.id, { isBusinessAssociate: org.isBusinessAssociate, payAtHub: org.skipPayment, tierKey: tier.key, now })
      : null,
  ]);

  return {
    orgId: org.id,
    isBusinessAssociate: org.isBusinessAssociate,
    skipPayment: org.skipPayment,
    markupPercent: Number(org.markupPercent),
    profileAddressComplete: isOrgAddressComplete(org), // NEW
    rewards: active && tier
      ? {
          ratePct: tier.ratePct,
          config: {
            payAtHubMultiplier: config.payAtHubMultiplier,
            maxEarnPct: config.maxEarnPct,
            campaignMaxPct: config.campaignMaxPct,
            maxPointsPerShipment: config.maxPointsPerShipment,
            redeem: config.redeem,
          },
          campaign: campaign ? { id: campaign.id, name: campaign.name, multiplier: campaign.multiplier } : null,
          payAtHub: org.skipPayment,
          gstRatePercent: {
            domestic: taxTreatmentFor(ShipmentMode.DOMESTIC).ratePercent,
            international: taxTreatmentFor(ShipmentMode.INTERNATIONAL).ratePercent,
          },
          redeem,
          coupons,
        }
      : null,
    self: {
      companyName: org.companyName,
      contactName: org.contactName,
      email: org.email,
      phone: org.phone,
      addressLine1: org.addressLine1,
      city: org.city,
      state: org.state,
      country: org.country,
      postalCode: org.postalCode,
    },
  };
}