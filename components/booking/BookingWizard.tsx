"use client";

import React from "react";
import {
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  Loader2,
  AlertTriangle,
  ExternalLink,
  Gift,
  Coins,
  Ticket,
} from "lucide-react";
import { useForm, type Path } from "react-hook-form";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";

import type { BookingFormData, BookingOrgContext } from "@/types/booking.types";
import { useBookingWizard, STEP_KEY } from "@/hooks/useBookingWizard";
import {
  saveBookingDraft,
  clearBookingDraft,
  type BookingDraftPayload,
} from "@/actions/book/bookingDraft.action";
import {
  modeSchema,
  senderPickupSchema,
  deliveryBillingSchema,
  domesticDeliveryBillingSchema,
  shipmentDetailsSchema,
  domesticShipmentDetailsSchema,
  makeKycSchema,
  makeDomesticKycSchema,
  serviceSchema,
  firstMileSchema,
} from "@/types/booking.schema";
import { isCompanyParty } from "@/lib/booking/domesticDocs";

import ProgressSteps from "./ProgessSteps";
import { BookingRailV2 } from "./BookingRailV2";
import ModeStep from "./steps/ModeStep";
import ReviewStep, { firstMileChargeOf } from "./steps/ReviewStep";
import { computeCheckout, type CouponChoice } from "@/lib/rewards/checkout";
import KycStep from "./steps/KycStep";
import ServiceSelectionStep from "./steps/ServiceStep";
import DomesticServiceStep from "./steps/DomesticServiceStep";
import FirstMileStep from "./steps/FirstMileStep";
import { SenderPickupStep } from "./steps/SenderPickupStep";
import { DeliveryBillingStep } from "./steps/DeliveryBillingStep";
import { createShipmentAction } from "@/actions/book/createShipment.action";
import type { PriceCheckFailure } from "@/lib/booking/priceCheck";
import { PriceChangedPanel } from "./PriceChangedPanel";
import ShipmentDetailsStep from "./steps/ShipmentDetailStep";
import DomesticShipmentDetailStep from "./steps/DomesticShipmentDetailStep";
import { TopUpModal } from "@/components/wallet/TopUpModal";
import { notifyWalletChanged } from "@/utils/wallet/events";
import { celebrate } from "@/lib/celebrate";
import { CountUp } from "@/components/rewards/CountUp";
import { cn } from "@/lib/utils";
import { useUiV2 } from "@/lib/ui/uiV2Store";
import { useIsArenaOrg } from "@/hooks/useIsArenaOrg";
import { brandServiceName } from "@/lib/branding/serviceName";
import { BookingSuccessV2, type BookingSuccessSummary } from "./BookingSuccessV2";

// Steps that are SELF-MANAGED rather than backed by react-hook-form: they hold
// arrays and file metadata that are edited through updateFormData, not
// register(), so handleNext validates them against form data directly instead
// of merging getValues() over it.
const SELF_MANAGED_STEPS: string[] = [
  STEP_KEY.MODE,
  STEP_KEY.SHIPMENT_DETAILS,
];

// Steps validated against RHF-registered fields via getValues() + a zod schema,
// keyed by the step's stable key (the list is dynamic — see useBookingWizard).
// The self-managed steps above are excluded, and so is KYC: its rules depend on
// the party's waiver and on the mode, so handleNext builds that schema
// per-attempt. Two entries branch on mode, because a domestic booking asks for
// a different shape of the same step.
function rhfSchemaFor(stepKey: string | undefined, isDomestic: boolean): any {
  switch (stepKey) {
    case STEP_KEY.SENDER:
      return senderPickupSchema;
    case STEP_KEY.CONSIGNEE:
      return isDomestic ? domesticDeliveryBillingSchema : deliveryBillingSchema;
    case STEP_KEY.SERVICE:
      return serviceSchema;
    case STEP_KEY.FIRST_MILE:
      return firstMileSchema;
    default:
      return undefined;
  }
}

// ---------------------------------------------------------------------------
// Wallet status the Review step reports up, used to gate the submit button.
// `loading: true` / `sufficient: false` is the safe default — the button
// stays disabled until a fresh balance check explicitly clears it.
// ---------------------------------------------------------------------------

interface WalletStatus {
  loading: boolean;
  sufficient: boolean;
}

const WALLET_STATUS_UNKNOWN: WalletStatus = {
  loading: true,
  sufficient: false,
};

// ---------------------------------------------------------------------------
// Success screen
// ---------------------------------------------------------------------------

type BookingRewardsResult = { pointsEarned: number | null; pointsUsed: number; couponDiscount: number; payAtHub: boolean };

function SuccessScreen(props: {
  shipmentNumber: string;
  shipmentId: string;
  paymentDeferred: boolean;
  /** Points earned (pending), points used and the coupon (rewardsSystem.md 18.2). */
  rewards?: BookingRewardsResult;
  /** What was booked, captured at submit, for the new look's receipt. */
  summary: BookingSuccessSummary | null;
  onReset: () => void;
}) {
  // Only ever shown after a booking is placed, never in the server render, so
  // the JS flag is safe here (lib/ui/uiV2Store.ts).
  const v2 = useUiV2();
  if (v2) {
    return (
      <BookingSuccessV2
        shipmentNumber={props.shipmentNumber}
        shipmentId={props.shipmentId}
        paymentDeferred={props.paymentDeferred}
        summary={props.summary}
        rewards={props.rewards && <RewardsReceipt rewards={props.rewards} />}
        onReset={props.onReset}
      />
    );
  }
  return <SuccessScreenV1 {...props} />;
}

function SuccessScreenV1({
  shipmentNumber,
  shipmentId,
  paymentDeferred,
  rewards,
  onReset,
}: {
  shipmentNumber: string;
  shipmentId: string;
  paymentDeferred: boolean;
  rewards?: BookingRewardsResult;
  onReset: () => void;
}) {
  // One soft burst on arrival. The ref keeps it to one under StrictMode's
  // double effects; a booking that saved or earned something pops a little more.
  const fired = React.useRef(false);
  const iconRef = React.useRef<HTMLDivElement>(null);
  const rewarded = !!rewards && (!!rewards.pointsEarned || rewards.pointsUsed > 0 || rewards.couponDiscount > 0);
  React.useEffect(() => {
    if (fired.current) return;
    fired.current = true;
    celebrate(rewarded ? "pop" : "spark", iconRef.current);
  }, [rewarded]);

  return (
    <div className="mx-auto max-w-xl py-20">
      <Card>
        <CardContent className="flex flex-col items-center py-16 text-center">
          <div
            ref={iconRef}
            className="flex h-16 w-16 items-center justify-center rounded-full bg-emerald-50 ring-8 ring-emerald-50/50 animate-in zoom-in-50 fade-in duration-500 dark:bg-emerald-950/40 dark:ring-emerald-950/20"
          >
            <CheckCircle2 className="h-8 w-8 text-emerald-600 dark:text-emerald-400" />
          </div>
          <h2 className="mt-6 text-xl font-semibold">Your shipment is booked</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {paymentDeferred
              ? "We've confirmed your booking and sent it to our operations team. You'll pay when your parcel reaches the hub."
              : "We've confirmed your booking and sent it to our operations team."}
          </p>
          {paymentDeferred && (
            <div className="mt-4 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-xs font-medium text-amber-700 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-400">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              Payment due at the hub
            </div>
          )}
          <div className="mt-4 rounded-lg border bg-muted/40 px-6 py-3 text-center">
            <p className="text-xs text-muted-foreground uppercase tracking-wider">
              Shipment number
            </p>
            <p className="mt-1 text-2xl font-bold font-mono tracking-wider text-foreground">
              {shipmentNumber}
            </p>
          </div>
          {rewards && <RewardsReceipt rewards={rewards} />}
          <div className="mt-6 flex gap-3">
            <Button variant="outline" asChild>
              <a href={`/shipments/${shipmentId}`}>
                <ExternalLink className="mr-2 h-4 w-4" />
                View shipment
              </a>
            </Button>
            <Button onClick={onReset}>Book another</Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

/** The new look's one-line receipt, from the data that was just booked. */
/** The opening banner for a booking started from a rate, a shipment or an address. */
function seedBannerText(seed: BookingFormData["seed"]): string | null {
  switch (seed?.kind) {
    case "rate":
      return "Started from your rate. The route and boxes are filled in; add the names, addresses and what is inside. The price is checked again on Rates.";
    case "rebook":
      return `Copied from ${seed.shipmentNumber}. Check everything is still right; rates are quoted fresh for this booking.`;
    case "address":
      return `Shipping to ${seed.label}. Their address is filled in.`;
    default:
      return null;
  }
}

function successSummaryOf(d: BookingFormData, netTotal: number | null, isArena: boolean): BookingSuccessSummary {
  const domestic = d.mode === "DOMESTIC";
  const name = d.selectedService?.productName ?? null;
  return {
    mode: domestic ? "DOMESTIC" : "INTERNATIONAL",
    from: d.consignor?.city || "Origin",
    to: (domestic ? d.consignee?.city : d.consignee?.city || d.consignee?.country) || "Destination",
    service: name ? (isArena ? name : brandServiceName(name)) : null,
    amount: netTotal,
    currency: d.currency || "INR",
    doorPickup: !!(d.pickupIncluded && d.firstMile),
    pickupCity: (d.pickupSameAsSender ? d.consignor?.city : d.pickup?.city) ?? "",
  };
}

/**
 * What the booking saved and earned, as a short receipt under the shipment
 * number. Rows appear only for what happened; amounts count up from zero.
 */
function RewardsReceipt({ rewards }: { rewards: BookingRewardsResult }) {
  const saved = rewards.couponDiscount + rewards.pointsUsed;
  const rows = [
    rewards.couponDiscount > 0 && { key: "coupon", icon: Ticket, label: "Coupon", value: rewards.couponDiscount, minus: true },
    rewards.pointsUsed > 0 && { key: "points", icon: Gift, label: "Paid with points", value: rewards.pointsUsed, minus: true },
  ].filter(Boolean) as { key: string; icon: typeof Gift; label: string; value: number; minus: boolean }[];
  if (rows.length === 0 && !rewards.pointsEarned) return null;

  return (
    <div className="mt-5 w-full max-w-sm overflow-hidden rounded-lg border text-left text-sm animate-in fade-in slide-in-from-bottom-2 duration-500">
      {rows.length > 0 && (
        <div className="space-y-1.5 px-4 py-3">
          {rows.map(({ key, icon: Icon, label, value }) => (
            <div key={key} className="flex items-center justify-between gap-3">
              <span className="flex items-center gap-2 text-muted-foreground">
                <Icon className="h-3.5 w-3.5" />
                {label}
              </span>
              <span className="font-medium text-emerald-700 dark:text-emerald-400">
                −<CountUp value={value} from={0} />
              </span>
            </div>
          ))}
          {rows.length > 1 && (
            <div className="flex items-center justify-between gap-3 border-t pt-1.5 font-medium text-foreground">
              <span>You saved</span>
              <CountUp value={saved} from={0} />
            </div>
          )}
        </div>
      )}
      {rewards.pointsEarned ? (
        <div className={cn("flex items-start gap-3 bg-amber-50/60 px-4 py-3 dark:bg-amber-950/20", rows.length > 0 && "border-t")}>
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-amber-100 dark:bg-amber-900/40">
            <Coins className="h-4 w-4 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="min-w-0">
            <p className="font-medium text-foreground">
              You earn <CountUp value={rewards.pointsEarned} from={0} /> in points
            </p>
            <p className="text-xs text-muted-foreground">
              {rewards.payAtHub ? "Unlocking once it is delivered and paid." : "Unlocking on delivery."}
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// BookingWizard
// ---------------------------------------------------------------------------

interface BookingWizardProps {
  orgContext: BookingOrgContext;
  initialDraft: BookingDraftPayload | null;
}

export default function BookingWizard({
  orgContext,
  initialDraft,
}: BookingWizardProps) {
  const {
    currentStep,
    currentStepKey,
    steps,
    formData,
    isFirstStep,
    isLastStep,
    goToNextStep,
    goToPreviousStep,
    goToStep,
    updateFormData,
    resetBooking,
  } = useBookingWizard(orgContext, initialDraft);

  const [submitting, setSubmitting] = React.useState(false);
  const [submitError, setSubmitError] = React.useState<string | null>(null);

  // Set when Pay was refused because the carrier's price moved
  // (createShipmentAction re-quotes at payment). Review shows old and new and
  // the customer accepts or goes back; it is never applied without them.
  const [priceChange, setPriceChange] = React.useState<
    Extract<PriceCheckFailure, { kind: "PRICE_CHANGED" }> | null
  >(null);
  // A message to show on the step we are about to jump to. Step changes clear
  // the banner (syncFormToStep), so it is handed over here and shown after.
  const pendingNoticeRef = React.useRef<string | null>(null);

  // Read straight off form data, never held in its own state: the mode is set
  // on step 0 and every branch below is a pure consequence of it, so a second
  // copy could only ever go stale.
  const isDomestic = formData.mode === "DOMESTIC";

  // Whether the sender is trading as a company, derived from the company-name
  // field on the sender step. On a domestic booking this decides both the
  // documents asked for and whether the KYC step exists at all — see
  // lib/booking/domesticDocs.ts for why it is derived rather than asked.
  const senderIsCompany = isCompanyParty(formData.consignor);

  // "Save & Next" persists the wizard state to a BookingDraft after each step
  // validates, so the user can leave and resume. `savingDraft` drives the
  // button's saving state; `draftResumed` shows a one-time "resumed" banner.
  const [savingDraft, setSavingDraft] = React.useState(false);
  const [draftResumed, setDraftResumed] = React.useState(!!initialDraft);

  // `submitting` (React state) only updates on the next render, so if the
  // auto-submit fired from onTopUpSuccess and a manual button click land
  // within the same tick, both can read submitting === false and both
  // call handleSubmit — which is how two createShipmentAction calls with
  // identical data ended up racing each other. A ref updates synchronously,
  // closing that window regardless of render timing.
  const submitLockRef = React.useRef(false);
  const [submitted, setSubmitted] = React.useState<{
    shipmentId: string;
    shipmentNumber: string;
    paymentDeferred: boolean;
    rewards?: BookingRewardsResult;
    summary: BookingSuccessSummary | null;
  } | null>(null);
  const isArenaOrg = useIsArenaOrg();

  // Set only when createShipmentAction fails specifically because the
  // wallet balance is too low. Holding the exact form data that was
  // submitted lets us retry the identical booking once the top-up lands,
  // without the user re-filling or re-clicking through anything. This is
  // the server-side safety net — it stays even though the button below is
  // now gated client-side too, because balance can still drift between
  // the Review check and the click (concurrent tab, concurrent shipment).
  const [shortfall, setShortfall] = React.useState<{
    amountRupees: number;
    finalData: BookingFormData;
  } | null>(null);

  // Reported up by KycStep once it has asked the server whether this party has
  // a live KYC waiver. Only decides which documents the KYC step is validated
  // against — createShipmentAction re-reads the waiver itself, so a tampered
  // value here buys nothing beyond a rejected booking.
  const [kycWaived, setKycWaived] = React.useState(false);

  // The Review step's final declaration: addresses, service and contents
  // checked, nothing prohibited in the boxes. Deliberately wizard state rather
  // than a BookingFormData field — it must be given on the screen that shows
  // the details it refers to, so it should NOT survive a resumed draft, and it
  // can't be clobbered by the RHF merge in handleNext.
  const [declarationAccepted, setDeclarationAccepted] = React.useState(false);

  // Reward points chosen on the Review step. Wizard state for the same reason
  // as the declaration: chosen against the balance shown on that screen, so it
  // never survives a resumed draft and is cleared whenever Review is re-entered.
  const [pointsToRedeem, setPointsToRedeem] = React.useState(0);
  // The coupon picked or typed on Review, and whether the customer removed the
  // auto-applied offer. Kept when Review is re-entered: a coupon is a choice
  // about the customer, not about the numbers on the screen, and it is checked
  // against the booking again on every render.
  const [chosenCoupon, setChosenCoupon] = React.useState<CouponChoice | null>(null);
  const [autoCouponDismissed, setAutoCouponDismissed] = React.useState(false);
  const router = useRouter();

  // Reported up by ReviewStep's WalletPaymentSummary. Drives whether the
  // "Pay & Place Booking" button is enabled on the last step.
  const [walletStatus, setWalletStatus] = React.useState<WalletStatus>(
    WALLET_STATUS_UNKNOWN,
  );

  // Reset to "unknown" every time Review is (re-)entered, so a stale
  // `sufficient: true` from a previous visit to this step can never enable
  // Pay before a fresh balance check completes. The declaration is cleared for
  // the same reason: someone who goes Back to fix an address is confirming a
  // different booking when they return, so they tick again.
  React.useEffect(() => {
    if (currentStepKey === STEP_KEY.REVIEW) {
      setWalletStatus(WALLET_STATUS_UNKNOWN);
      setDeclarationAccepted(false);
      setPointsToRedeem(0);
    }
  }, [currentStepKey]);

  const {
    register,
    getValues,
    watch,
    setValue,
    setError,
    clearErrors,
    getFieldState,
    formState: { errors },
    reset,
  } = useForm<BookingFormData>({
    mode: "onChange",
    defaultValues: formData,
  });

  /**
   * Re-seed the RHF tree from the wizard's own state, but only when the step
   * changes. `reset(formData)` with `formData` in the dependency list ran on
   * EVERY keystroke while on the self-managed Shipment Details step (that step
   * calls updateFormData on every change), resetting the entire form tree
   * dozens of times a second.
   *
   * This used to be a latest-ref plus a mirroring effect to keep it fed. That is
   * precisely what an effect event does, so both are gone: `formData` is read
   * when the event fires, always current, and never a reason to re-run.
   */
  const syncFormToStep = React.useEffectEvent(() => {
    // A new step starts clean: last step's banner and flagged fields belong to
    // last step. Cleared before the reset so its value event finds nothing to
    // re-check.
    flaggedRef.current = null;
    setSubmitError(pendingNoticeRef.current);
    pendingNoticeRef.current = null;
    setPriceChange(null);
    reset(formData);
  });

  React.useEffect(() => {
    syncFormToStep();
  }, [currentStep]);

  // ── Submit ───────────────────────────────────────────────────────────────
  // The review step's money: gross, coupon, points, net, points earned.
  const reviewCheckout = React.useMemo(
    () =>
      formData.selectedService
        ? computeCheckout({
            mode: formData.mode === "DOMESTIC" ? "DOMESTIC" : "INTERNATIONAL",
            consigneeCountry: formData.consignee?.country,
            service: formData.selectedService,
            firstMileCharge: firstMileChargeOf(formData),
            rewards: orgContext.rewards,
            markupPercent: orgContext.markupPercent,
            chosenCoupon,
            autoDismissed: autoCouponDismissed,
            pointsRequested: pointsToRedeem,
          })
        : null,
    [formData, orgContext.rewards, orgContext.markupPercent, chosenCoupon, autoCouponDismissed, pointsToRedeem],
  );

  const handleSubmit = async (finalData: BookingFormData) => {
    // Nothing books without the declaration, including the paths that submit
    // on their own (auto-submit after an inline top-up, retry after the
    // shortfall modal) rather than through the gated button.
    if (!declarationAccepted) {
      setSubmitError(
        "Please confirm the declaration above before placing your booking.",
      );
      return;
    }
    if (submitLockRef.current) return;
    submitLockRef.current = true;

    setSubmitError(null);
    setPriceChange(null);
    setSubmitting(true);
    try {
      // Exactly what the review step showed, from the same pure module.
      const sent = finalData.selectedService
        ? computeCheckout({
            mode: finalData.mode === "DOMESTIC" ? "DOMESTIC" : "INTERNATIONAL",
            consigneeCountry: finalData.consignee?.country,
            service: finalData.selectedService,
            firstMileCharge: firstMileChargeOf(finalData),
            rewards: orgContext.rewards,
            markupPercent: orgContext.markupPercent,
            chosenCoupon,
            autoDismissed: autoCouponDismissed,
            pointsRequested: pointsToRedeem,
          })
        : null;
      const result = await createShipmentAction(finalData, {
        pointsToRedeem: sent?.pointsUsed ?? 0,
        coupon: sent?.coupon
          ? { couponId: sent.coupon.offer.id, code: sent.coupon.code, expectedDiscount: sent.coupon.discount }
          : null,
      });

      if (result.success) {
        // Booking is now a real Shipment — the draft has served its purpose.
        // Fire-and-forget: a failed cleanup shouldn't block the success screen.
        void clearBookingDraft();
        // The debit already committed server-side; refresh the header chip now
        // so the spent balance shows without waiting for a manual refresh. A
        // skipPayment org spends nothing, but re-reading a still-correct number
        // is harmless.
        notifyWalletChanged();
        setSubmitted({
          shipmentId: result.shipmentId,
          shipmentNumber: result.shipmentNumber,
          paymentDeferred: result.paymentDeferred,
          rewards: result.rewards,
          summary: successSummaryOf(finalData, sent?.netTotal ?? null, isArenaOrg),
        });
        return;
      }

      if (result.insufficientFunds) {
        // Don't surface this as a generic error banner — open the top-up
        // modal instead, prefilled with the shortfall (editable upward),
        // and hold onto finalData so the retry below resubmits the exact
        // same booking once the wallet is funded.
        setShortfall({
          amountRupees: result.insufficientFunds.shortfallRupees,
          finalData,
        });
        return;
      }

      if (result.priceCheck) {
        const check = result.priceCheck;
        if (check.kind === "PRICE_CHANGED") {
          // The panel says it all; no second red banner under it.
          setPriceChange(check);
          return;
        }
        if (check.kind === "SERVICE_UNAVAILABLE") {
          // Drop the choice the carrier no longer offers and take the customer
          // to the step where they pick again, with the reason shown there.
          const key = check.leg === "firstMile" ? STEP_KEY.FIRST_MILE : STEP_KEY.SERVICE;
          updateFormData(
            check.leg === "firstMile" ? { firstMile: null } : { selectedService: null },
          );
          const index = steps.findIndex((s) => s.key === key);
          if (index >= 0) {
            pendingNoticeRef.current = result.message;
            goToStep(index);
            return;
          }
        }
        // QUOTE_FAILED falls through to the banner: try again in a minute.
      }

      if (result.couponRejected) {
        // Nothing was charged. Drop the coupon, auto-applied ones included, so
        // the same refusal cannot repeat, and re-read the offers.
        setChosenCoupon(null);
        setAutoCouponDismissed(true);
        setPointsToRedeem(0);
        router.refresh();
      }

      if (result.pointsRejected) {
        // Nothing was charged. Points go back to off, so the customer picks
        // again against the limits shown now rather than resubmitting a number
        // the server has just refused.
        setPointsToRedeem(0);
        // Re-read the page's org context, which carries the points balance,
        // so the panel offers what is actually there now. Client state, the
        // form included, survives a refresh.
        router.refresh();
      }

      if (result.fieldErrors) {
        Object.entries(result.fieldErrors).forEach(([path, msg]) => {
          setError(path as any, { type: "server", message: msg as string });
        });
      }
      setSubmitError(result.message);
      toast.error("Booking not placed", { description: result.message });
    } catch {
      setSubmitError("Something went wrong. Please try again.");
      toast.error("We could not confirm your booking", {
        description: "Check Shipments before you try again, in case it went through.",
      });
    } finally {
      setSubmitting(false);
      submitLockRef.current = false;
    }
  };

  // Persist the wizard state as a BookingDraft, then advance. Saving to the
  // step the user is moving TO (currentStep + 1) so a resume lands them there.
  // A failed save is non-fatal — we still advance; the next "Save & Next"
  // re-attempts persistence. The `draftResumed` banner is dismissed on the
  // first save so it doesn't linger past the resumed step.
  const warnDraftNotSaved = () =>
    toast.warning("Your progress was not saved", {
      id: "draft",
      description: "You can carry on. Keep this page open, and we will try again on the next step.",
    });

  const saveDraftAndNext = async (data: BookingFormData) => {
    setSavingDraft(true);
    // Where the booking was started from only words the first screen's banner.
    // Dropped on the first save, so a later resume says "Resumed" as usual.
    if (data.seed) {
      data = { ...data, seed: null };
      updateFormData({ seed: null });
    }
    try {
      const saved = await saveBookingDraft(currentStep + 1, data);
      if (!saved.ok) warnDraftNotSaved();
    } catch {
      // Advancing without a saved draft is fine, but say so: leaving now loses it.
      warnDraftNotSaved();
    } finally {
      setSavingDraft(false);
      setDraftResumed(false);
    }
    goToNextStep();
  };

  // Scroll to (and focus) the first field that failed validation, so the user
  // is taken straight to what needs fixing rather than hunting for a red line.
  // Fields are matched by their RHF-registered `name` attribute; controlled
  // widgets without a name (checkboxes/comboboxes) simply no-op here — the
  // top-level banner still tells the user what's wrong.
  const focusFirstInvalidField = (paths: string[]) => {
    if (typeof document === "undefined" || paths.length === 0) return;
    requestAnimationFrame(() => {
      for (const path of paths) {
        const el = document.querySelector<HTMLElement>(
          `[name="${CSS.escape(path)}"]`,
        );
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "center" });
          el.focus({ preventScroll: true });
          return;
        }
      }
    });
  };

  // Belt-and-braces: whatever the UI did, never let "same as X" mean "empty
  // address" downstream. saveBookingDraft / createShipmentAction should never
  // have to guess — they always receive a complete address either way.
  function normalizeLinkedAddresses(data: BookingFormData): BookingFormData {
    return {
      ...data,
      pickup: data.pickupSameAsSender ? { ...data.consignor } : data.pickup,
      billing: data.billingSameAsDelivery
        ? { ...data.consignee }
        : data.billing,
    };
  }

  // ── Step rules ───────────────────────────────────────────────────────────
  // Shared by "Save & Next" and the live re-check below, so the two can never
  // disagree about what this step needs.

  // Self-managed steps hold arrays and file metadata edited through
  // updateFormData rather than register(), so their RHF values are empty and
  // merging getValues() over form data would wipe what the user just did.
  // They validate against form data directly instead.
  const isSelfManagedStep =
    !!currentStepKey && SELF_MANAGED_STEPS.includes(currentStepKey);

  function mergedValues(): BookingFormData & Record<string, any> {
    return normalizeLinkedAddresses({ ...formData, ...getValues() });
  }

  function checkStep(values: BookingFormData) {
    if (isSelfManagedStep) {
      const schema =
        currentStepKey === STEP_KEY.MODE
          ? modeSchema
          : isDomestic
            ? domesticShipmentDetailsSchema
            : shipmentDetailsSchema;
      return schema.safeParse(values);
    }
    // KYC is the one step whose rules are not fixed. Internationally they come
    // from the export matrix, shortened to Aadhaar alone when the party has a
    // live waiver (a flag KycStep resolved server-side). Domestically the
    // export matrix does not apply at all: it is Aadhaar for an individual
    // sender and nothing for a company one. Either way the schema is built
    // per-attempt rather than looked up. KYC requirements also branch by
    // shipmentType, read straight off the merged form.
    const schema =
      currentStepKey === STEP_KEY.KYC
        ? isDomestic
          ? makeDomesticKycSchema(senderIsCompany)
          : makeKycSchema(kycWaived)
        : rhfSchemaFor(currentStepKey, isDomestic);
    return schema?.safeParse(values);
  }

  // ── Live re-check after a failed "Save & Next" ───────────────────────────
  // Errors used to be set once, on the click, and then left alone. Typed
  // fields cleared themselves, but anything filled by a picker, toggle or
  // upload (setValue), the box list, and the red banner kept showing an error
  // the user had already fixed until they clicked again.
  //
  // So after a failed attempt, every edit re-runs this step's rules over the
  // fields that attempt flagged: fixed ones clear, ones broken again come
  // back, and the banner counts what is left (or goes away). Fields the
  // attempt did not flag are left alone until the next click, so nothing new
  // turns red while someone is still filling the step in. `null` = no failed
  // attempt on this step; `[]` = a self-managed step, banner only.
  const flaggedRef = React.useRef<string[] | null>(null);

  const recheckFlagged = React.useEffectEvent(() => {
    const flagged = flaggedRef.current;
    if (!flagged) return;

    const result = checkStep(isSelfManagedStep ? formData : mergedValues());
    const issues: { path: PropertyKey[]; message: string }[] =
      result && !result.success ? result.error.issues : [];

    if (isSelfManagedStep) {
      setSubmitError(issues[0]?.message ?? null);
      if (issues.length === 0) flaggedRef.current = null;
      return;
    }

    const failing = new Map<string, string>();
    for (const i of issues) {
      const path = i.path.join(".");
      if (!failing.has(path)) failing.set(path, i.message);
    }

    const left: string[] = [];
    for (const path of flagged) {
      const message = failing.get(path);
      const field = path as Path<BookingFormData>;
      const shown = getFieldState(field).error;
      if (message) {
        left.push(message);
        if (shown?.message !== message) {
          setError(field, { type: "manual", message });
        }
      } else if (shown) {
        clearErrors(field);
      }
    }

    setSubmitError(
      left.length === 0
        ? null
        : left.length === 1
          ? left[0]
          : `Please fix the ${left.length} highlighted fields before continuing.`,
    );
  });

  // RHF edits: typing, and every setValue from a picker or toggle. Deferred a
  // tick so react-hook-form's own change handling (which clears a typed
  // field's error) has finished and does not undo the re-check.
  React.useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sub = watch(() => {
      clearTimeout(timer);
      timer = setTimeout(recheckFlagged, 0);
    });
    return () => {
      clearTimeout(timer);
      sub.unsubscribe();
    };
  }, [watch]);

  // Edits that go through updateFormData instead (boxes, mode, uploads).
  React.useEffect(() => {
    recheckFlagged();
  }, [formData]);

  // ── Next / Submit ────────────────────────────────────────────────────────
  const handleNext = async () => {
    setSubmitError(null);

    // Self-managed steps validate form data as it stands (see checkStep).
    if (isSelfManagedStep) {
      const result = checkStep(formData);
      if (result && !result.success) {
        flaggedRef.current = [];
        setSubmitError(
          result.error.issues[0]?.message ??
            "Please complete this step before continuing.",
        );
        return;
      }
      flaggedRef.current = null;
      if (isLastStep) {
        await handleSubmit(formData);
      } else {
        await saveDraftAndNext(formData);
      }
      return;
    }

    const merged = mergedValues();

    // Re-validate from a clean slate so a field the user just corrected
    // doesn't keep a stale red line: only fields that fail *this* pass stay
    // highlighted.
    clearErrors();

    const result = checkStep(merged);

    if (result && !result.success) {
      const issues = result.error.issues;
      flaggedRef.current = issues
        .map((i: { path: PropertyKey[] }) => i.path.join("."))
        .filter((p: string) => p !== "");
      issues.forEach((issue: any) => {
        setError(issue.path.join(".") as any, {
          type: "manual",
          message: issue.message,
        });
      });

      // Always give top-level feedback next to the button. Inline field
      // errors alone made a failed "Save & Next" look like a dead button:
      // the offending field could be scrolled far above the fold, or have
      // no visible error slot at all (e.g. the "pickup same as sender"
      // toggle, or a collapsed pickup/billing block), so nothing appeared
      // to happen. Summarise here and jump the user to the first bad field.
      setSubmitError(
        issues.length === 1
          ? issues[0].message
          : `Please fix the ${issues.length} highlighted fields before continuing.`,
      );
      focusFirstInvalidField(issues.map((i: any) => i.path.join(".")));
      return;
    }

    flaggedRef.current = null;
    updateFormData(merged);

    if (isLastStep) {
      // On Review, formData (merged with nothing new — Review has no RHF
      // fields) is already the complete payload. The wallet gate below
      // ensures this only fires once balance has been confirmed sufficient.
      await handleSubmit(merged);
    } else {
      await saveDraftAndNext(merged);
    }
  };

  // ── Success ──────────────────────────────────────────────────────────────
  if (submitted) {
    return (
      <SuccessScreen
        shipmentNumber={submitted.shipmentNumber}
        shipmentId={submitted.shipmentId}
        paymentDeferred={submitted.paymentDeferred}
        rewards={submitted.rewards}
        summary={submitted.summary}
        onReset={() => {
          setSubmitted(null);
          resetBooking();
        }}
      />
    );
  }

  // On the Review step, the Pay button stays disabled until we've
  // confirmed (via WalletPaymentSummary's callback) that the balance is
  // sufficient. If there's somehow no selected service yet, don't block —
  // the schema validation earlier in the wizard already guards against
  // reaching Review without one, and ServiceBlock/ReviewStep surface that
  // as an error state instead.
  // skipPayment orgs defer payment to the hub — there's no wallet check to
  // pass, and WalletPaymentSummary never reports a status, so the gate must be
  // bypassed entirely (otherwise walletStatus stays loading/insufficient and
  // the button would never enable).
  const walletBlocking =
    isLastStep &&
    !orgContext.skipPayment &&
    !!formData.selectedService &&
    (walletStatus.loading || !walletStatus.sufficient);

  // The declaration gates the booking on every org, paid or deferred.
  const declarationBlocking = isLastStep && !declarationAccepted;

  // ── Main render ──────────────────────────────────────────────────────────
  return (
    // New look (v2): the step card and a sticky rail side by side; the rail
    // takes over from the stepper. Switched by CSS, see BookingRailV2.
    <div className="mx-auto max-w-6xl py-8 v2:lg:grid v2:lg:grid-cols-[minmax(0,1fr)_17rem] v2:lg:items-start v2:lg:gap-6">
      <Card className="min-w-0">
        <CardHeader className="v2:lg:hidden">
          <ProgressSteps currentStep={currentStep} steps={steps} />
        </CardHeader>

        <CardContent>
          {draftResumed && (
            <div className="mb-6 flex items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 px-4 py-2.5 text-sm">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" />
              <span className="text-muted-foreground">
                {seedBannerText(formData.seed) ??
                  "Resumed your saved booking. Pick up where you left off. Your progress is saved each time you continue."}
              </span>
            </div>
          )}

          <div className="space-y-8">
            {currentStepKey === STEP_KEY.MODE && (
              <ModeStep
                data={formData}
                onChange={(partial) => updateFormData(partial)}
                setValue={setValue}
              />
            )}

            {currentStepKey === STEP_KEY.SENDER && (
              <SenderPickupStep
                orgContext={orgContext}
                register={register}
                watch={watch}
                setValue={setValue}
                clearErrors={clearErrors}
                errors={errors}
                clientError={(errors as any).selectedClient?.message}
                isDomestic={isDomestic}
              />
            )}

            {currentStepKey === STEP_KEY.CONSIGNEE && (
              <DeliveryBillingStep
                orgContext={orgContext}
                register={register}
                watch={watch}
                setValue={setValue}
                clearErrors={clearErrors}
                errors={errors}
                isDomestic={isDomestic}
              />
            )}

            {currentStepKey === STEP_KEY.SHIPMENT_DETAILS &&
              (isDomestic ? (
                <DomesticShipmentDetailStep
                  data={formData}
                  onChange={(partial) =>
                    updateFormData(partial as Partial<BookingFormData>)
                  }
                  error={submitError ?? undefined}
                />
              ) : (
                <ShipmentDetailsStep
                  data={formData}
                  onChange={(partial) =>
                    updateFormData(partial as Partial<BookingFormData>)
                  }
                  error={submitError ?? undefined}
                />
              ))}

            {currentStepKey === STEP_KEY.KYC && (
              <KycStep
                watch={watch}
                setValue={setValue}
                errors={errors}
                shipmentType={formData.shipmentType}
                party={
                  formData.shipmentOwnerMode === "EXISTING_CLIENT" &&
                  formData.selectedClient
                    ? {
                        partyType: "CLIENT",
                        clientId: formData.selectedClient.id,
                      }
                    : { partyType: "ORG", orgId: orgContext.orgId }
                }
                onWaiverChange={setKycWaived}
                isDomestic={isDomestic}
                senderIsCompany={senderIsCompany}
              />
            )}

            {currentStepKey === STEP_KEY.SERVICE &&
              (isDomestic ? (
                <DomesticServiceStep
                  watch={watch}
                  setValue={setValue}
                  errors={errors}
                  formData={formData}
                  onChange={(partial) => updateFormData(partial)}
                  rewards={orgContext.rewards}
                />
              ) : (
                <ServiceSelectionStep
                  watch={watch}
                  setValue={setValue}
                  errors={errors}
                  formData={formData}
                  rewards={orgContext.rewards}
                />
              ))}

            {currentStepKey === STEP_KEY.FIRST_MILE && (
              <FirstMileStep
                watch={watch}
                setValue={setValue}
                errors={errors}
                formData={formData}
              />
            )}

            {currentStepKey === STEP_KEY.REVIEW && (
              <ReviewStep
                data={formData}
                skipPayment={orgContext.skipPayment}
                accepted={declarationAccepted}
                onAcceptedChange={setDeclarationAccepted}
                rewards={orgContext.rewards}
                checkout={reviewCheckout}
                onPointsChange={setPointsToRedeem}
                onCouponChoose={(choice) => {
                  setChosenCoupon(choice);
                  setSubmitError(null);
                }}
                onCouponRemove={() => {
                  // Removing a chosen coupon brings the auto offer back only
                  // if the customer never removed that one.
                  if (chosenCoupon) setChosenCoupon(null);
                  else setAutoCouponDismissed(true);
                }}
                onWalletStatusChange={(info) =>
                  setWalletStatus({
                    loading: info.loading,
                    sufficient: info.sufficient,
                  })
                }
                onTopUpSuccess={() => {
                  // Balance just cleared via the inline top-up — complete
                  // the booking automatically instead of making the user
                  // click Pay a second time.
                  handleSubmit(formData);
                }}
              />
            )}

            {currentStepKey === STEP_KEY.REVIEW && priceChange && (
              <PriceChangedPanel
                change={priceChange}
                onAccept={() => {
                  // The carrier's options become the ones on screen; the rail,
                  // coupon and points all re-work from them. Pay is pressed
                  // again, and the server checks again.
                  updateFormData({
                    selectedService: priceChange.service,
                    ...(priceChange.firstMile ? { firstMile: priceChange.firstMile } : {}),
                  });
                  setPriceChange(null);
                }}
                onBackToRates={() => {
                  setPriceChange(null);
                  const index = steps.findIndex((s) => s.key === STEP_KEY.SERVICE);
                  if (index >= 0) goToStep(index);
                }}
              />
            )}

            {/* Submit error — not shown on the Shipment Details step, which renders
                its own inline error via the `error` prop above. */}
            {submitError && currentStepKey !== STEP_KEY.SHIPMENT_DETAILS && (
              <div
                className="flex items-start gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm"
                aria-live="polite"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
                <p className="text-destructive">{submitError}</p>
              </div>
            )}

            {/* Navigation */}
            <div className="flex items-center justify-between border-t pt-6">
              <Button
                type="button"
                variant="outline"
                disabled={isFirstStep || submitting}
                onClick={goToPreviousStep}
              >
                <ChevronLeft className="mr-2 h-4 w-4" />
                <span className="v2:hidden">Previous</span>
                <span className="hidden v2:inline">Back</span>
              </Button>

              <div className="flex flex-col items-end gap-1.5">
                <Button
                  type="button"
                  disabled={
                    submitting ||
                    savingDraft ||
                    walletBlocking ||
                    declarationBlocking ||
                    (isLastStep && !!priceChange)
                  }
                  onClick={handleNext}
                >
                  {submitting ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      {/* Pay asks the carrier for the price again before
                          anything is charged, which takes a few seconds. */}
                      {isLastStep ? "Confirming price and booking…" : "Submitting…"}
                    </>
                  ) : savingDraft ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Saving…
                    </>
                  ) : isLastStep ? (
                    orgContext.skipPayment ? (
                      "Place Booking"
                    ) : (
                      "Pay & Place Booking"
                    )
                  ) : (
                    <>
                      {/* The draft still saves on every step; the new look
                          says so in the rail rather than on the button. */}
                      <span className="v2:hidden">Save &amp; Next</span>
                      <span className="hidden v2:inline">Continue</span>
                      <ChevronRight className="ml-2 h-4 w-4" />
                    </>
                  )}
                </Button>
                {isLastStep && priceChange ? (
                  <p className="text-xs text-muted-foreground">
                    Accept the new price above, or go back to rates.
                  </p>
                ) : declarationBlocking ? (
                  <p className="text-xs text-muted-foreground">
                    Tick the confirmation above to place your booking.
                  </p>
                ) : (
                  walletBlocking &&
                  !walletStatus.loading && (
                    <p className="text-xs text-muted-foreground">
                      Top up your wallet above to continue.
                    </p>
                  )
                )}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <BookingRailV2
        steps={steps}
        currentStep={currentStep}
        formData={formData}
        checkout={reviewCheckout}
        onStepClick={goToStep}
      />

      {/* Server-side insufficient-funds fallback — prefilled with the
          shortfall, editable upward. Covers the case where balance was
          sufficient at the Review check but drifted before the atomic
          debit ran (e.g. a concurrent shipment in another tab). On
          success, silently retries the exact same booking. */}
      {shortfall && (
        <TopUpModal
          open={!!shortfall}
          onOpenChange={(open) => {
            if (!open) setShortfall(null);
          }}
          suggestedAmount={shortfall.amountRupees}
          reasonLabel={`shipment ${formData.consignor.city || "?"} → ${formData.consignee.city || "?"}`}
          onSuccess={async () => {
            const pending = shortfall.finalData;
            setShortfall(null);
            await handleSubmit(pending);
          }}
        />
      )}
    </div>
  );
}
