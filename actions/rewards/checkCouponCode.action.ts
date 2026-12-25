"use server";

import * as Sentry from "@sentry/nextjs";

import { requireOrg } from "@/utils/auth-helper";
import { rewardsCouponsActiveFor } from "@/lib/rewards/flags";
import { lookupCode, recordWrongCode, wrongCodeLimitReached } from "@/lib/rewards/couponLedger";
import { isValidCouponCode, normaliseCouponCode, type CouponOffer } from "@/lib/rewards/coupons";

/**
 * A code typed on the review step. Runs the account checks (dates, limits,
 * audience) and hands back the offer; the review step runs the booking checks
 * itself, and the booking transaction runs everything again.
 *
 * Wrong codes are counted per org and refused past the hourly limit, so codes
 * cannot be guessed (rewardsSystem.md section 9.4).
 */
export async function checkCouponCodeAction(
  rawCode: string,
): Promise<{ ok: true; offer: CouponOffer; code: string } | { ok: false; message: string }> {
  return Sentry.withScope(async (scope) => {
    scope.setTag("action", "checkCouponCode");
    try {
      const org = await requireOrg();
      scope.setTag("orgId", org.id);
      if (!rewardsCouponsActiveFor(org)) return { ok: false, message: "Coupons aren't available right now." };

      const code = normaliseCouponCode(rawCode);
      if (!isValidCouponCode(code)) {
        return { ok: false, message: "Codes are 4 to 20 letters and numbers." };
      }

      if (await wrongCodeLimitReached(org.id)) {
        return { ok: false, message: "Too many codes that didn't work. Try again in an hour." };
      }

      const result = await lookupCode({ id: org.id, isBusinessAssociate: org.isBusinessAssociate }, code);
      if (!result.ok) {
        if (result.wrong) await recordWrongCode(org.id);
        return { ok: false, message: result.message };
      }
      return { ok: true, offer: result.offer, code };
    } catch (error) {
      Sentry.captureException(error);
      return { ok: false, message: "We couldn't check that code. Please try again." };
    }
  });
}
