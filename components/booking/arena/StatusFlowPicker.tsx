"use client";

import { useId } from "react";
import { Check } from "lucide-react";

import { ShipmentStatus } from "@/generated/prisma";
import { cn } from "@/lib/utils";
import { SHIPMENT_JOURNEY_STEP } from "@/utils/statusConfigColors";

// ---------------------------------------------------------------------------
// StatusFlowPicker: a shipment's status as the journey it is on, rather than a
// list of eleven words (docs/uiUxReview.md 7.10).
//
// The five steps of the journey run top to bottom with the ones already passed
// ticked, so "what comes next" is the row under "Now". Statuses that are not
// steps (a hold, missing papers, a cancellation) sit apart underneath. Every
// status stays selectable, backwards included: ops corrects mistakes here.
//
// Native radios underneath, so arrow keys and screen readers work as expected.
// ---------------------------------------------------------------------------

const JOURNEY: ShipmentStatus[] = [
  ShipmentStatus.BOOKED,
  ShipmentStatus.PROCESSING,
  ShipmentStatus.IN_TRANSIT,
  ShipmentStatus.OUT_FOR_DELIVERY,
  ShipmentStatus.DELIVERED,
];

type Option = { value: ShipmentStatus; label: string };

export function StatusFlowPicker({
  current,
  selected,
  onSelect,
  options,
  disabled,
  className,
}: {
  current: ShipmentStatus;
  selected: ShipmentStatus;
  onSelect: (status: ShipmentStatus) => void;
  options: Option[];
  disabled?: boolean;
  className?: string;
}) {
  const name = useId();
  const currentStep = SHIPMENT_JOURNEY_STEP[current] ?? 0;
  const label = (value: ShipmentStatus) => options.find((o) => o.value === value)?.label ?? value;
  const others = options.filter((o) => !JOURNEY.includes(o.value));

  const radio = (value: ShipmentStatus) => (
    <input
      type="radio"
      name={name}
      value={value}
      checked={selected === value}
      disabled={disabled}
      onChange={() => onSelect(value)}
      className="sr-only"
    />
  );

  return (
    <fieldset className={cn("min-w-0", className)}>
      <legend className="sr-only">New status</legend>

      <div>
        {JOURNEY.map((value, i) => {
          const isCurrent = current === value;
          const isSelected = selected === value;
          // A hold keeps the step it paused at: that step is reached, not passed.
          const passed = i + 1 < currentStep;
          return (
            <label
              key={value}
              className={cn(
                "relative flex h-10 cursor-pointer items-center gap-3 rounded-lg px-2 text-body transition-colors",
                "has-focus-visible:ring-2 has-focus-visible:ring-ring",
                isSelected ? "bg-primary-soft font-medium text-primary-soft-foreground" : "hover:bg-muted/60",
                disabled && "cursor-not-allowed opacity-60",
              )}
            >
              {radio(value)}
              {i < JOURNEY.length - 1 && (
                <span
                  aria-hidden
                  className={cn(
                    "absolute top-7.5 left-[1.0625rem] h-5 w-px",
                    passed ? "bg-primary" : "bg-border",
                  )}
                />
              )}
              <span
                aria-hidden
                className={cn(
                  "relative z-10 flex size-5 shrink-0 items-center justify-center rounded-full border bg-card transition-colors",
                  passed && "border-primary bg-primary text-primary-foreground",
                  !passed && (isSelected || isCurrent) && "border-primary",
                )}
              >
                {passed ? (
                  <Check className="size-3" strokeWidth={3} />
                ) : (
                  (isSelected || isCurrent) && <span className="size-2 rounded-full bg-primary motion-safe:animate-pop-in" />
                )}
              </span>
              <span className="flex-1">{label(value)}</span>
              {isCurrent && <span className="text-meta font-normal text-muted-foreground">Now</span>}
            </label>
          );
        })}
      </div>

      <p className="mt-4 mb-2 text-label text-muted-foreground">Something else</p>
      <div className="flex flex-wrap gap-1.5">
        {others.map(({ value, label: text }) => {
          const isSelected = selected === value;
          return (
            <label
              key={value}
              className={cn(
                "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-label transition-colors",
                "has-focus-visible:ring-2 has-focus-visible:ring-ring",
                isSelected
                  ? "border-primary bg-primary-soft text-primary-soft-foreground"
                  : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                disabled && "cursor-not-allowed opacity-60",
              )}
            >
              {radio(value)}
              {text}
              {current === value && <span className="font-normal text-muted-foreground">(now)</span>}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
