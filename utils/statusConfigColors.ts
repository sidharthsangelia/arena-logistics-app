import { ShipmentStatus } from "@/generated/prisma";
import { TONE_BADGE_V2, TONE_DOT_V2, type Tone } from "@/lib/ui/tone";

export const STATUS_CONFIG: Record<
  ShipmentStatus,
  {
    label: string;
    description: string;
    /** The redesign's status tone (lib/ui/tone.ts). */
    tone: Tone;
    className: string;
    dotClassName: string;
  }
> = {
  DRAFT: {
    tone: "neutral",
    label: "Draft",
    description:
      "Your booking is being prepared and has not been submitted yet.",
    className: "bg-secondary text-secondary-foreground border-border " + TONE_BADGE_V2.neutral,
    dotClassName: "bg-muted-foreground/40 " + TONE_DOT_V2.neutral,
  },
  PENDING_PAYMENT: {
    tone: "warning",
    label: "Pending Payment",
    description:
      "Your shipment is awaiting payment confirmation before it can be processed.",
    className:
      "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/30 dark:text-amber-400 dark:border-amber-800 " + TONE_BADGE_V2.warning,
    dotClassName: "bg-amber-500 " + TONE_DOT_V2.warning,
  },
  BOOKED: {
    tone: "info",
    label: "Booked",
    description:
      "Your shipment has been confirmed and is in the operations queue for processing.",
    className:
      "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/30 dark:text-blue-400 dark:border-blue-800 " + TONE_BADGE_V2.info,
    dotClassName: "bg-blue-500 " + TONE_DOT_V2.info,
  },
  PROCESSING: {
    tone: "info",
    label: "Processing",
    description:
      "Our operations team is preparing your shipment: labels, AWB, and carrier booking.",
    className:
      "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/30 dark:text-indigo-400 dark:border-indigo-800 " + TONE_BADGE_V2.info,
    dotClassName: "bg-indigo-500 " + TONE_DOT_V2.info,
  },
  DOCUMENTS_PENDING: {
    tone: "warning",
    label: "Documents Pending",
    description:
      "We need additional documents from you to proceed. Please check your email or contact support.",
    className:
      "bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-950/30 dark:text-orange-400 dark:border-orange-800 " + TONE_BADGE_V2.warning,
    dotClassName: "bg-orange-500 " + TONE_DOT_V2.warning,
  },
  IN_TRANSIT: {
    tone: "info",
    label: "In Transit",
    description:
      "Your shipment has been handed over to the carrier and is on its way to the destination.",
    className:
      "bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/30 dark:text-sky-400 dark:border-sky-800 " + TONE_BADGE_V2.info,
    dotClassName: "bg-sky-500 " + TONE_DOT_V2.info,
  },
  CUSTOMS_HOLD: {
    tone: "danger",
    label: "Customs Hold",
    description:
      "Your shipment is being held at customs. Our team is working to resolve this. We will contact you if any action is needed.",
    className:
      "bg-red-50 text-red-700 border-red-200 dark:bg-red-950/30 dark:text-red-400 dark:border-red-800 " + TONE_BADGE_V2.danger,
    dotClassName: "bg-red-500 " + TONE_DOT_V2.danger,
  },
  OUT_FOR_DELIVERY: {
    tone: "info",
    label: "Out for Delivery",
    description: "Your shipment is out for final delivery today.",
    className:
      "bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/30 dark:text-violet-400 dark:border-violet-800 " + TONE_BADGE_V2.info,
    dotClassName: "bg-violet-500 " + TONE_DOT_V2.info,
  },
  DELIVERED: {
    tone: "success",
    label: "Delivered",
    description:
      "Your shipment has been successfully delivered to the destination.",
    className:
      "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-400 dark:border-emerald-800 " + TONE_BADGE_V2.success,
    dotClassName: "bg-emerald-500 " + TONE_DOT_V2.success,
  },
  CANCELLED: {
    tone: "neutral",
    label: "Cancelled",
    description:
      "This shipment has been cancelled. Contact support if you believe this is an error.",
    className: "bg-secondary text-muted-foreground border-border " + TONE_BADGE_V2.neutral,
    dotClassName: "bg-muted-foreground/30 " + TONE_DOT_V2.neutral,
  },
  ON_HOLD: {
    tone: "warning",
    label: "On Hold",
    description:
      "Your shipment is temporarily on hold. Our team will reach out with more information.",
    className:
      "bg-yellow-50 text-yellow-700 border-yellow-200 dark:bg-yellow-950/30 dark:text-yellow-400 dark:border-yellow-800 " + TONE_BADGE_V2.warning,
    dotClassName: "bg-yellow-500 " + TONE_DOT_V2.warning,
  },
};
/**
 * Where a shipment sits on the five-step journey the new shipment lists draw
 * as a progress bar (docs/uiUxReview.md 5.2, decision D11):
 *
 *   1 Booked · 2 Processing · 3 In transit · 4 Out for delivery · 5 Delivered
 *
 * Null for statuses that are not on the journey yet or have left it (draft,
 * awaiting payment, cancelled, on hold), which draw no bar. Documents pending
 * sits on step 2 because it happens while ops prepare the shipment, and a
 * customs hold stays on step 3 because the parcel is already abroad.
 */
export const SHIPMENT_JOURNEY_STEPS = 5;

export const SHIPMENT_JOURNEY_STEP: Record<ShipmentStatus, number | null> = {
  DRAFT: null,
  PENDING_PAYMENT: null,
  BOOKED: 1,
  PROCESSING: 2,
  DOCUMENTS_PENDING: 2,
  IN_TRANSIT: 3,
  CUSTOMS_HOLD: 3,
  OUT_FOR_DELIVERY: 4,
  DELIVERED: 5,
  CANCELLED: null,
  ON_HOLD: null,
};
