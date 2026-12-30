/**
 * app/api/inngest/route.ts
 *
 * Where Inngest reaches our background functions.
 *
 * The path matters: /api/inngest is what the dev server auto-discovers and what
 * the cloud platform expects. Moving it means configuring discovery by hand for
 * no benefit.
 *
 * Node runtime, explicitly. It is the default, but this route renders PDFs
 * through @react-pdf/renderer, which needs Node streams and cannot run on the
 * edge. Stating it here means a future global change of default does not turn
 * invoice generation into a runtime error that only shows up in production.
 *
 * maxDuration covers the whole chain: render, upload, and the confirmation
 * email. Each step is short, but Inngest invokes the endpoint once per step and
 * the render is the slowest of them.
 */

import { serve } from "inngest/next";

import { inngest } from "@/lib/inngest/client";
import { bookDomesticCourier } from "@/lib/inngest/functions/bookDomesticCourier";
import { bookFirstMilePickup } from "@/lib/inngest/functions/bookFirstMilePickup";
import { bookInternationalCarrier } from "@/lib/inngest/functions/bookInternationalCarrier";
import { flagStalledCarrierBookings } from "@/lib/inngest/functions/flagStalledCarrierBookings";
import { finaliseRateSweep } from "@/lib/inngest/functions/finaliseRateSweep";
import { generateShipmentInvoice } from "@/lib/inngest/functions/generateShipmentInvoice";
import { issueCreditNote } from "@/lib/inngest/functions/issueCreditNote";
import { ledgerWeekly } from "@/lib/inngest/functions/ledgerWeekly";
import { readVendorBill } from "@/lib/inngest/functions/readVendorBill";
import { ledgerRazorpayDaily, ledgerRazorpayRange } from "@/lib/inngest/functions/ledgerRazorpaySync";
import { planRateSweep } from "@/lib/inngest/functions/planRateSweep";
import { prepareImportPdfs } from "@/lib/inngest/functions/prepareImportPdfs";
import { rewardsDaily } from "@/lib/inngest/functions/rewardsDaily";
import { rewardsMonthly } from "@/lib/inngest/functions/rewardsMonthly";
import { rewardsWeekly } from "@/lib/inngest/functions/rewardsWeekly";
import { sweepRateLane } from "@/lib/inngest/functions/sweepRateLane";
import { syncCarrierTracking } from "@/lib/inngest/functions/syncCarrierTracking";

export const runtime = "nodejs";
export const maxDuration = 60;

export const { GET, POST, PUT } = serve({
  client: inngest,
  functions: [
    generateShipmentInvoice,
    issueCreditNote,
    bookDomesticCourier,
    flagStalledCarrierBookings,
    bookInternationalCarrier,
    bookFirstMilePickup,

    // The scheduled international rate sweep. Three functions, one job: see
    // lib/inngest/functions/planRateSweep.ts for how they fit together.
    //
    // maxDuration above still applies and is still fine. Each of these is a
    // sequence of short steps; the long waits are step.sleep, which suspends the
    // run rather than holding this handler open.
    planRateSweep,
    sweepRateLane,
    finaliseRateSweep,

    // Every 4 hours: move shipment status from carrier scans, batched so one
    // step covers 50 shipments. See the cost note in its file.
    syncCarrierTracking,

    // PDFs for a range of bulk-imported invoices, ten per step. See its file.
    prepareImportPdfs,

    // Daily: point expiry, missed-sync catch-up, held welcome bonuses,
    // anniversaries and the ledger reconciliation. See its file.
    rewardsDaily,
    rewardsMonthly,
    rewardsWeekly,

    // Monday 09:00 IST: the admin ledger summary to the allowlisted users.
    ledgerWeekly,
    // Reads a vendor's PDF bill with the AI reader; the model call itself is
    // made by Inngest (step.ai.infer), so it is not bound by maxDuration.
    readVendorBill,
    // Razorpay settlement report into the ledger: daily, and on demand.
    ledgerRazorpayDaily,
    ledgerRazorpayRange,
  ],
});
