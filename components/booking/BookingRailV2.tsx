"use client";

import { Check } from "lucide-react";

import { useIsArenaOrg } from "@/hooks/useIsArenaOrg";
import type { StepKey } from "@/hooks/useBookingWizard";
import { STEP_KEY } from "@/hooks/useBookingWizard";
import { brandServiceName } from "@/lib/branding/serviceName";
import { cn } from "@/lib/utils";
import type { Checkout } from "@/lib/rewards/checkout";
import type { BookingFormData, BookingStep } from "@/types/booking.types";

// ---------------------------------------------------------------------------
// The booking wizard's sticky rail in the new look (UI_V2, decision D10,
// docs/uiUxReview.md 7.3). It replaces the dots-and-bar stepper.
//
// Every step is listed down the rail. A finished step shows a one-line summary
// of what was entered (so the customer always sees what they are buying) and
// can be clicked to go back to it, which is exactly what pressing Back that
// many times would do. Steps ahead cannot be jumped to: each one validates on
// Continue.
//
// Rendered hidden and shown by CSS (`v2:lg:block`), never by the JS flag: the
// wizard renders on the server, where the flag store is not set yet, and a
// JS switch would paint the old stepper first and then jump.
// ---------------------------------------------------------------------------

function money(amount: number, currency: string) {
  const digits = Number.isInteger(amount) ? 0 : 2;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(amount);
}

function place(city: string, other: string) {
  return [city, other].filter(Boolean).join(", ");
}

function summaryFor(
  key: StepKey,
  data: BookingFormData,
  serviceName: (name: string) => string,
): string | null {
  switch (key) {
    case STEP_KEY.MODE:
      return data.mode === "DOMESTIC" ? "Domestic" : "International";
    case STEP_KEY.SENDER:
      return place(data.consignor.city, data.consignor.postalCode) || null;
    case STEP_KEY.CONSIGNEE:
      return (
        place(
          data.consignee.city,
          data.mode === "DOMESTIC" ? data.consignee.postalCode : data.consignee.country,
        ) || null
      );
    case STEP_KEY.SHIPMENT_DETAILS: {
      const boxes = data.boxes.reduce((n, b) => n + (b.quantity || 0), 0);
      const kg = data.boxes.reduce((n, b) => n + (b.quantity || 0) * (b.weightKg || 0), 0);
      if (!boxes) return null;
      return `${boxes} box${boxes === 1 ? "" : "es"}, ${Number(kg.toFixed(2))} kg`;
    }
    case STEP_KEY.KYC:
      return "Done";
    case STEP_KEY.SERVICE:
      return data.selectedService ? serviceName(data.selectedService.productName) : null;
    case STEP_KEY.FIRST_MILE:
      return data.firstMile ? "Door pickup booked" : null;
    default:
      return null;
  }
}

export function BookingRailV2({
  steps,
  currentStep,
  formData,
  checkout,
  onStepClick,
  className,
}: {
  steps: (BookingStep & { key: StepKey })[];
  currentStep: number;
  formData: BookingFormData;
  /**
   * The wizard's live checkout (computeCheckout), the same object the Review
   * step renders, so the coupon and points taken off there show here at once.
   */
  checkout?: Checkout | null;
  /** Go back to a finished step. Only called with an index below currentStep. */
  onStepClick: (index: number) => void;
  className?: string;
}) {
  const isArena = useIsArenaOrg();
  // Customers see the white-labelled service name, as on the rate cards.
  const serviceName = (name: string) => (isArena ? name : brandServiceName(name));
  const service = formData.selectedService;
  const seedRate = formData.seedRate ?? null;
  const onReview = steps[currentStep]?.key === STEP_KEY.REVIEW;

  // Same lines and the same sum as the Review step's totals block, so the two
  // can never disagree.
  const firstMile = formData.pickupIncluded && formData.firstMile ? formData.firstMile.price : 0;
  const couponDiscount = checkout?.couponDiscount ?? 0;
  const pointsUsed = checkout?.pointsUsed ?? 0;
  const payable = service
    ? Math.max(0, service.price + firstMile - couponDiscount - pointsUsed)
    : 0;
  const lines: { label: string; amount: number; saving?: boolean }[] = service
    ? [
        { label: formData.mode === "DOMESTIC" ? "Courier delivery" : "Shipping", amount: service.price },
        ...(firstMile > 0 ? [{ label: "Door pickup", amount: firstMile }] : []),
        ...(couponDiscount > 0 ? [{ label: "Coupon", amount: couponDiscount, saving: true }] : []),
        ...(pointsUsed > 0 ? [{ label: "Reward points", amount: pointsUsed, saving: true }] : []),
      ]
    : [];

  return (
    <aside
      className={cn("hidden self-start v2:lg:sticky v2:lg:top-6 v2:lg:block", className)}
      aria-label="Booking progress"
    >
      {/* Never taller than the window, so the rate at the foot stays reachable
          on a short screen while the rail is pinned. */}
      <div className="max-h-[calc(100svh-3rem)] overflow-y-auto rounded-xl bg-card shadow-raised ring-1 ring-border">
        <div className="flex h-12 items-center justify-between border-b px-4">
          <p className="text-heading text-foreground">Your booking</p>
          <p className="text-meta tabular-nums text-muted-foreground">
            Step {currentStep + 1} of {steps.length}
          </p>
        </div>

        <ol className="p-2">
          {steps.map((step, i) => {
            const done = i < currentStep;
            const active = i === currentStep;
            const summary = done ? summaryFor(step.key, formData, serviceName) : null;
            const body = (
              <>
                <span
                  className={cn(
                    "mt-px flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums",
                    done && "bg-primary text-primary-foreground",
                    active && "bg-primary-soft text-primary-soft-foreground ring-1 ring-primary",
                    !done && !active && "bg-muted text-muted-foreground",
                  )}
                >
                  {done ? <Check className="size-3" /> : i + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span
                    className={cn(
                      "block h-5 text-label leading-5",
                      active ? "font-semibold text-foreground" : done ? "text-foreground" : "text-muted-foreground",
                    )}
                  >
                    {step.name}
                  </span>
                  {summary && (
                    <span className="block h-4 truncate text-meta text-muted-foreground">{summary}</span>
                  )}
                </span>
              </>
            );

            return (
              <li key={step.id}>
                {done ? (
                  <button
                    type="button"
                    onClick={() => onStepClick(i)}
                    className="flex w-full items-start gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-muted"
                    title={`Back to ${step.name}`}
                  >
                    {body}
                  </button>
                ) : (
                  <div
                    aria-current={active ? "step" : undefined}
                    className={cn("flex items-start gap-3 rounded-lg px-2 py-2", active && "bg-muted/60")}
                  >
                    {body}
                  </div>
                )}
              </li>
            );
          })}
        </ol>

        <div className="border-t px-4 py-3">
          {lines.length > 1 && (
            <dl className="mb-2 space-y-1 border-b pb-2">
              {lines.map((line) => (
                <div key={line.label} className="flex justify-between gap-3 text-meta">
                  <dt className={line.saving ? "text-tone-success" : "text-muted-foreground"}>{line.label}</dt>
                  <dd className={cn("tabular-nums", line.saving ? "text-tone-success" : "text-foreground")}>
                    {line.saving ? "−" : ""}
                    {money(line.amount, service!.currency)}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          {/* Started from a rate card and not chosen again yet: the rail shows
              what the card said, labelled as such. It is confirmed on Rates
              and again at Pay (docs/uiUxReview.md 7.11). Same rows and heights
              as the other two states. */}
          <p className="text-meta text-muted-foreground">
            {lines.length > 1 ? "Total payable" : !service && seedRate ? "Price on the rate card" : "Rate"}
          </p>
          <p className="mt-0.5 h-7.5 text-title tabular-nums text-foreground">
            {service ? (
              money(payable, service.currency)
            ) : seedRate ? (
              <span className="text-muted-foreground">{money(seedRate.price, seedRate.currency)}</span>
            ) : (
              <span className="text-body leading-7.5 text-subtle-foreground">Picked on Rates</span>
            )}
          </p>
          <p className="h-4 truncate text-meta text-subtle-foreground">
            {service && !onReview
              ? "Final amount on Review"
              : !service && seedRate
                ? `${serviceName(seedRate.productName)}, checked again on Rates`
                : ""}
          </p>
        </div>
      </div>
    </aside>
  );
}
