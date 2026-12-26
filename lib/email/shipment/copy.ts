// Deliberately NOT `server-only`, following the same reasoning as the booking
// mappers: this module is pure functions over plain data, it holds no secrets
// and reaches nothing, and everything that decides what a customer is TOLD
// belongs somewhere a test can reach it. See utils/awbReadyEmail.test.ts.

import { ShipmentStatus, FirstMileStatus } from "@/generated/prisma";
import { EMAIL_MILESTONES, isEmailMilestone } from "./milestones";

// Re-exported so existing importers (send.ts) keep a single import site.
export { EMAIL_MILESTONES, isEmailMilestone };

/**
 * Everything the template needs to render a status email. Assembled from the
 * Shipment row + its addresses in send.ts, so the template and copy never
 * touch Prisma directly.
 */
export interface ShipmentEmailContext {
  shipmentNumber: string;
  /** First name preferred; falls back to a warm generic in the template. */
  senderName: string | null;
  originLabel: string; // "New Delhi, India"
  destinationLabel: string; // "Dubai, UAE"
  serviceName: string | null; // carrier/product, e.g. "DHL Express Worldwide"
  pieces: number; // number of boxes
  weightLabel: string | null; // "12.50 kg"
  trackingNumber: string | null; // HAWB, once ops has it
  trackingUrl: string | null; // carrier public tracking page, once available
  /**
   * Reward points the booking earns (rewardsSystem.md 18.3). Set only when the
   * reader is the account that earns them, never a business associate's
   * client, who has no points and should not learn the BA's.
   */
  pointsEarned?: number | null;
}

export interface MilestoneCopy {
  subject: string;
  /** Hidden inbox-preview line shown after the subject in most clients. */
  preheader: string;
  /** Big line at the top of the card. */
  headline: string;
  /** Body paragraphs, in order. Plain sentences, no markup. */
  paragraphs: string[];
  /** Optional "what happens next" checklist. Empty = section hidden. */
  nextSteps: string[];
  /** Whether to surface the tracking number / button (when data exists). */
  showTracking: boolean;
  /**
   * Caption above the number in the tracking block. Defaults to "Tracking
   * number", which is right for every status email. The airway bill email
   * overrides it, because the number it shows IS the waybill and calling it
   * something else in the one email that carries the document would be odd.
   */
  trackingLabel?: string;
  /** Small reassurance line under the header badge. */
  statusLabel: string;
}

/**
 * Returns the copy for a milestone status, or null if this status does not
 * warrant a customer email. Language is intentionally warm and specific so it
 * reads as if a coordinator wrote it, not a system.
 */
export function getMilestoneCopy(
  status: ShipmentStatus,
  ctx: ShipmentEmailContext,
): MilestoneCopy | null {
  const route = `${ctx.originLabel} to ${ctx.destinationLabel}`;

  switch (status) {
    case ShipmentStatus.BOOKED:
      return {
        subject: `Your shipment is confirmed (${ctx.shipmentNumber})`,
        preheader: `We have your booking for ${route} and our team is already on it.`,
        headline: "Your shipment is confirmed",
        statusLabel: "Booked",
        paragraphs: [
          `Thank you for booking with us. We have received your shipment ${ctx.shipmentNumber} from ${route}, and it now has our full attention.`,
          `Here is what happens next. Our team will confirm your booking directly with the carrier and generate your airway bill. This usually takes a little time, so please do not worry if you do not see a tracking number right away. As soon as your airway bill is issued, we will send it to you along with everything you need to follow the journey.`,
          ...(ctx.pointsEarned
            ? [
                `This booking earns you ${ctx.pointsEarned.toLocaleString("en-IN")} reward points. They unlock when the shipment is delivered, and you can use them on a future booking.`,
              ]
            : []),
          `You are in good hands. If anything at all comes up in the meantime, simply reply to this email and a real person on our team will get back to you.`,
        ],
        nextSteps: [
          "We confirm your shipment with the carrier",
          "We generate and share your airway bill",
          "You receive tracking details and can follow every step",
        ],
        showTracking: false,
      };

    case ShipmentStatus.PROCESSING:
      return {
        subject: `We are preparing your shipment (${ctx.shipmentNumber})`,
        preheader: `Shipment ${ctx.shipmentNumber} is being processed and prepared for dispatch.`,
        headline: "We are preparing your shipment",
        statusLabel: "Processing",
        paragraphs: [
          `Good news. Your shipment ${ctx.shipmentNumber} is now being processed by our team.`,
          `We are coordinating with the carrier, preparing your documents and getting your airway bill ready. Once it is issued, your tracking details will be on their way to you so you can follow the shipment from ${route}.`,
          `We will keep you posted at every step. If you have any questions, just reply to this email.`,
        ],
        nextSteps: [
          "Carrier booking and documents are being finalised",
          "Your airway bill is being generated",
          "Tracking details follow as soon as they are ready",
        ],
        showTracking: false,
      };

    case ShipmentStatus.IN_TRANSIT:
      return {
        subject: `Your shipment is on its way (${ctx.shipmentNumber})`,
        preheader: `Shipment ${ctx.shipmentNumber} is now in transit toward ${ctx.destinationLabel}.`,
        headline: "Your shipment is on its way",
        statusLabel: "In transit",
        paragraphs: [
          `Your shipment ${ctx.shipmentNumber} is now in transit and moving from ${route}.`,
          ctx.trackingNumber
            ? `You can follow its progress using the tracking details below. We will continue to keep an eye on it from our side too.`
            : `We are tracking its progress closely and will share live tracking details with you shortly.`,
          `As always, reply to this email if there is anything you would like to know.`,
        ],
        nextSteps: [],
        showTracking: true,
      };

    case ShipmentStatus.OUT_FOR_DELIVERY:
      return {
        subject: `Your shipment is out for delivery (${ctx.shipmentNumber})`,
        preheader: `Shipment ${ctx.shipmentNumber} is on its final leg to ${ctx.destinationLabel}.`,
        headline: "Your shipment is out for delivery",
        statusLabel: "Out for delivery",
        paragraphs: [
          `Almost there. Your shipment ${ctx.shipmentNumber} is out for delivery and on its final leg to ${ctx.destinationLabel}.`,
          `Please make sure someone is available to receive it. If you need anything at this stage, reply to this email and we will help right away.`,
        ],
        nextSteps: [],
        showTracking: true,
      };

    case ShipmentStatus.DELIVERED:
      return {
        subject: `Your shipment has been delivered (${ctx.shipmentNumber})`,
        preheader: `Shipment ${ctx.shipmentNumber} has arrived safely at ${ctx.destinationLabel}.`,
        headline: "Your shipment has been delivered",
        statusLabel: "Delivered",
        paragraphs: [
          `Your shipment ${ctx.shipmentNumber} has been delivered safely to ${ctx.destinationLabel}. We hope everything arrived exactly as expected.`,
          `It was a pleasure handling this for you. When you are ready to send your next shipment, we would love to take care of it. Thank you for trusting us.`,
        ],
        nextSteps: [],
        showTracking: true,
      };

    default:
      return null;
  }
}

/**
 * Copy for "your airway bill is ready", sent once the carrier has issued the
 * waybill and we hold the label.
 *
 * THIS EMAIL EXISTS BECAUSE THE BOOKING EMAIL PROMISES IT. Read the BOOKED copy
 * above: "As soon as your airway bill is issued, we will send it to you along
 * with everything you need to follow the journey." Before this, nothing kept
 * that promise — the label simply appeared on the shipment page and the customer
 * had to go looking. The label PDF rides along as an attachment, so the promise
 * is kept in full rather than as a link to go and fetch it.
 *
 * Not a milestone email: the shipment's status does not change when a waybill is
 * issued. The consignment is still BOOKED; we simply hold the document for it
 * now. That is why this has its own copy function rather than a case in
 * getMilestoneCopy, which is keyed on status.
 *
 * `ctx.trackingNumber` carries the AWB and `trackingLabel` renames the block to
 * match, so the number in the email is the number printed on the label.
 */
export function getAwbReadyCopy(
  ctx: ShipmentEmailContext,
  options: {
    carrierName: string | null;
    /**
     * How many labels are attached. A domestic shipment carries two for one
     * waybill — the courier's own label and Arena's rendering of it — and a
     * customer opening two near-identical PDFs with no explanation would
     * reasonably wonder which is the real one. The copy answers that outright.
     */
    labelCount: number;
  },
): MilestoneCopy {
  const route = `${ctx.originLabel} to ${ctx.destinationLabel}`;
  const carrier = options.carrierName?.trim() || null;
  const labelCount = Math.max(0, Math.trunc(options.labelCount));

  return {
    subject: `Your airway bill is ready (${ctx.shipmentNumber})`,
    preheader: `Airway bill ${ctx.trackingNumber ?? ""} has been issued for shipment ${ctx.shipmentNumber}.`.trim(),
    headline: "Your airway bill is ready",
    statusLabel: "Airway bill issued",
    paragraphs: [
      `As promised, here is the airway bill for your shipment ${ctx.shipmentNumber} from ${route}. It has now been confirmed${carrier ? ` with ${carrier}` : ""} and the waybill number below is what identifies your consignment from here on.`,
      labelCount === 0
        ? `Your shipping label is on your shipment page, ready to print and attach to the parcel before it is handed over.`
        : labelCount === 1
          ? `Your shipping label is attached to this email. Please print it and attach it securely to the parcel before it is handed over. A copy is also saved on your shipment page, so you can download it again at any time.`
          : `Two versions of the same label are attached to this email: the carrier's own label and Arena's. They carry the identical waybill number and barcode, so either will scan, and printing the first one is always safe. Please print one, attach it securely to the parcel before it is handed over, and ignore the other. Both are saved on your shipment page too.`,
      `Keep this number to hand. If anything at all comes up, simply reply to this email and a real person on our team will help.`,
    ],
    nextSteps: [
      "Print the label and attach it to your parcel",
      "Hand the parcel over to the carrier",
      "Follow the journey with your airway bill number",
    ],
    showTracking: true,
    trackingLabel: "Airway bill number",
  };
}

/**
 * Copy for the door → hub (first-mile) leg. Only the two stages the sender
 * actually cares about get an email: the courier collecting the parcel, and the
 * parcel reaching the hub where the international leg begins. The in-between
 * transit hop is intentionally silent for a leg this short.
 *
 * `ctx.trackingNumber` / `ctx.trackingUrl` here carry the FIRST-MILE courier's
 * details, not the HAWB — the caller overrides them before rendering.
 */
export function getFirstMileMilestoneCopy(
  status: FirstMileStatus,
  ctx: ShipmentEmailContext,
): MilestoneCopy | null {
  switch (status) {
    case FirstMileStatus.PICKED_UP:
      return {
        subject: `Your parcel has been picked up (${ctx.shipmentNumber})`,
        preheader: `A courier has collected shipment ${ctx.shipmentNumber} and is taking it to our hub.`,
        headline: "Your parcel has been picked up",
        statusLabel: "Picked up",
        paragraphs: [
          `Good news. A local courier has collected your parcel for shipment ${ctx.shipmentNumber} from ${ctx.originLabel}.`,
          `It is now on its way to our carrier hub, where your international shipment begins. We will let you know as soon as it arrives, and your onward tracking details will follow from there.`,
          ctx.trackingNumber
            ? `You can follow the pickup leg using the tracking details below.`
            : `If anything comes up in the meantime, just reply to this email and a real person will help.`,
        ],
        nextSteps: [
          "The courier delivers your parcel to our hub",
          "We confirm arrival and prepare the international leg",
          "You receive onward tracking details",
        ],
        showTracking: true,
      };

    case FirstMileStatus.ARRIVED_AT_HUB:
      return {
        subject: `Your parcel has reached our hub (${ctx.shipmentNumber})`,
        preheader: `Shipment ${ctx.shipmentNumber} has arrived at the hub and the international leg is next.`,
        headline: "Your parcel has reached our hub",
        statusLabel: "Arrived at hub",
        paragraphs: [
          `Your parcel for shipment ${ctx.shipmentNumber} has arrived safely at our carrier hub.`,
          `Our team now takes over to book the international carrier and prepare your airway bill. We will keep you posted at every step from here, and your tracking details will be on their way once the airway bill is issued.`,
          `As always, reply to this email if there is anything you would like to know.`,
        ],
        nextSteps: [
          "We confirm your shipment with the international carrier",
          "We generate and share your airway bill",
          "You can follow the journey to the destination",
        ],
        showTracking: false,
      };

    default:
      return null;
  }
}
