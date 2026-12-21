/**
 * DELIPACK DOMESTIC RATE ADAPTER
 * -----------------------------------------------------------------------------
 * Prices an India → India LTL move on Delipack's Delhivery B2B accounts through
 * their Delhivery-compatible freight estimate (POST /freight/estimate).
 *
 * EVERY configured account is priced, in parallel, and EVERY quote is
 * returned, each carrying its account key as `courierId`. The reduction to
 * the cheapest happens at the viewer boundary (lib/rates/sourcingAccounts.ts),
 * so customers see one "Delhivery" row and Arena staff see both accounts.
 * The booking adapter books on the account in `courierId`.
 *
 * The lane's transit time comes from GET /tat/estimate, asked once per lane:
 * it is Delhivery's network TAT, not an account property.
 *
 * Bookable: see lib/booking-adapters/vendors/delipack.
 */

import { BaseVendorAdapter } from "../../core/base.adapter";
import type { FetchRatesResult } from "../../core/base.adapter";
import { RateAdapterError } from "../../core/errors";
import type { CanonicalRateRequest, RateQuote } from "../../core/types";
import { applyDomesticCarrierRules } from "@/lib/rates/domesticCarrierRules";
import { delipackAccounts, delipackConfigurationGap } from "@/lib/delipack/accounts";
import { DelipackApiError, freightEstimate, pincodeService, tatEstimate } from "@/lib/delipack/client";
import {
  DelipackRateInputError,
  buildFreightEstimateBody,
  classifyDelipackRateError,
  mapFreightEstimate,
  readServiceability,
} from "@/lib/delipack/rateShape";
import type {
  DelipackFreightEstimateBody,
  DelipackFreightEstimateData,
} from "@/lib/delipack/types";

const VENDOR_ID = "delipack";

interface Fanout {
  body: DelipackFreightEstimateBody;
  accountKeys: string[];
}

interface FanoutResult {
  estimates: Array<{ accountKey: string; data: DelipackFreightEstimateData }>;
  tatDays: number | null;
}

export class DelipackDomesticAdapter extends BaseVendorAdapter<Fanout, FanoutResult> {
  readonly vendorId = VENDOR_ID;
  readonly vendorName = "Delipack";

  protected transformRequest(input: CanonicalRateRequest): Fanout {
    const gap = delipackConfigurationGap();
    if (gap) throw new RateAdapterError(VENDOR_ID, gap, { kind: "CONFIG_ERROR" });

    try {
      return {
        body: buildFreightEstimateBody(input),
        accountKeys: delipackAccounts().map((a) => a.key),
      };
    } catch (err) {
      if (err instanceof DelipackRateInputError) {
        throw new RateAdapterError(VENDOR_ID, err.message, { kind: "NO_SERVICE", cause: err });
      }
      throw err;
    }
  }

  /** Throws only when no account produced a quote and at least one truly failed. */
  protected async callVendorApi(request: Fanout): Promise<FanoutResult> {
    const lead = request.accountKeys[0];
    const [origin, destination, tat, ...settled] = await Promise.allSettled([
      pincodeService(lead, request.body.source_pin),
      pincodeService(lead, request.body.consignee_pin),
      tatEstimate(lead, request.body.source_pin, request.body.consignee_pin),
      ...request.accountKeys.map((key) => freightEstimate(key, request.body)),
    ]);

    // The estimate prices ANY pincode, served or not (live, 2026-12-21: 999999
    // got a full quote). Serviceability is its own call, and a lane that fails
    // it is not quoted. A serviceability call that errored for another reason
    // does not block the quote: the booking would be refused cleanly.
    const ends = [
      { end: origin, needCod: false },
      { end: destination, needCod: request.body.payment_mode === "cod" },
    ];
    for (const { end, needCod } of ends) {
      const verdict =
        end.status === "fulfilled"
          ? readServiceability(end.value, { needCod })
          : end.reason instanceof DelipackApiError &&
              classifyDelipackRateError(end.reason.status, end.reason.message).unserviceable
            ? "unserved"
            : "unknown";
      if (verdict === "unserved") return { estimates: [], tatDays: null };
    }

    const estimates: FanoutResult["estimates"] = [];
    const failures: Array<{ key: string; err: unknown }> = [];

    settled.forEach((result, i) => {
      const accountKey = request.accountKeys[i];
      if (result.status === "fulfilled") {
        estimates.push({ accountKey, data: result.value });
        return;
      }
      const err = result.reason;
      const verdict =
        err instanceof DelipackApiError ? classifyDelipackRateError(err.status, err.message) : null;
      // "Not served" is an answer, not a fault.
      if (verdict?.unserviceable) return;
      failures.push({ key: accountKey, err });
    });

    if (estimates.length === 0 && failures.length > 0) {
      const first = failures[0].err;
      const status = first instanceof DelipackApiError ? first.status : undefined;
      const message = failures
        .map((f) => `${f.key}: ${f.err instanceof Error ? f.err.message : String(f.err)}`)
        .join("; ");
      const verdict = classifyDelipackRateError(status, message);
      throw new RateAdapterError(VENDOR_ID, message, {
        kind: verdict.kind,
        status,
        retryAfterSeconds: first instanceof DelipackApiError ? first.retryAfterSeconds : undefined,
        retriable: verdict.retriable,
        cause: first,
      });
    }

    // One account failing beside another that quoted is not worth failing
    // the quote over, but someone should eventually notice it.
    for (const f of failures) {
      console.warn(
        `[${VENDOR_ID}] ${f.key} did not quote: ${f.err instanceof Error ? f.err.message : String(f.err)}`,
      );
    }

    const tatDays =
      tat.status === "fulfilled" && typeof tat.value?.tat === "number" ? tat.value.tat : null;
    return { estimates, tatDays };
  }

  protected transformResponse(response: FanoutResult): RateQuote[] {
    return response.estimates.flatMap((e) =>
      mapFreightEstimate(e.data, {
        vendorId: this.vendorId,
        vendorName: this.vendorName,
        accountKey: e.accountKey,
        tatDays: response.tatDays,
      }),
    );
  }

  /** Our own courier eligibility rules apply whoever quoted. */
  async fetchRates(input: CanonicalRateRequest): Promise<FetchRatesResult> {
    const result = await super.fetchRates(input);
    return { ...result, quotes: applyDomesticCarrierRules(result.quotes, input) };
  }
}
