"use client";

import * as React from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, MapPin, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Money } from "@/components/ui/money";
import { CopyButton } from "@/components/booking/CopyButton";
import { celebrate } from "@/lib/celebrate";

// ---------------------------------------------------------------------------
// The booking's finishing moment in the new look (docs/uiUxReview.md 7.3).
//
// Shown after a booking is placed, so it is client only and can follow the
// look with useUiV2 (BookingWizard decides). One raised card:
//
//   the gold plane mark, "Your shipment is booked"
//   the shipment number in the display size, with copy
//   a one-line receipt: route, service, what was paid (or is due at the hub)
//   what happens next, three steps that differ for domestic and international
//   View shipment (primary), Track, Book another
//
// The mark is one of the two places the gold plane appears (the other is
// sign-in), so it stays special.
// ---------------------------------------------------------------------------

export interface BookingSuccessSummary {
  mode: "DOMESTIC" | "INTERNATIONAL";
  from: string;
  to: string;
  service: string | null;
  /** What was charged, or what is due at the hub, after coupon and points. */
  amount: number | null;
  currency: string;
  doorPickup: boolean;
  pickupCity: string;
}

type Step = { title: string; body: string };

function nextSteps(s: BookingSuccessSummary, paymentDeferred: boolean): Step[] {
  if (s.mode === "DOMESTIC") {
    return [
      { title: "Your label arrives", body: "Usually within minutes, as a notification and an email with the label attached." },
      { title: "Print it and stick it on", body: "Flat on the largest side of the box, with the barcode uncovered." },
      { title: "The courier collects it", body: `From your pickup address in ${s.pickupCity || "your city"}. Track it any time with the shipment number.` },
    ];
  }
  return [
    { title: "We check your booking", body: "Our operations team reviews it and your documents, and gets in touch if anything is missing." },
    { title: "Your label arrives", body: "Once the carrier issues the airway bill, you get a notification and an email with the label." },
    s.doorPickup
      ? { title: "We collect from your door", body: `Pickup is booked from ${s.pickupCity || "your address"}. Keep the parcel packed with the label on.` }
      : {
          title: "Get the parcel to our hub",
          body: paymentDeferred
            ? "Bring or send it with the label attached. You pay once it reaches the hub."
            : "Bring or send it with the label attached.",
        },
  ];
}

export function BookingSuccessV2({
  shipmentNumber,
  shipmentId,
  paymentDeferred,
  summary,
  rewards,
  onReset,
}: {
  shipmentNumber: string;
  shipmentId: string;
  paymentDeferred: boolean;
  summary: BookingSuccessSummary | null;
  /** The rewards receipt, already built by the wizard. */
  rewards?: React.ReactNode;
  onReset: () => void;
}) {
  const fired = React.useRef(false);
  const markRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (fired.current) return;
    fired.current = true;
    celebrate("spark", markRef.current);
  }, []);

  const steps = summary ? nextSteps(summary, paymentDeferred) : [];

  return (
    <div className="mx-auto max-w-2xl py-12">
      <section className="overflow-hidden rounded-xl bg-card shadow-raised ring-1 ring-border animate-in fade-in slide-in-from-bottom-2 duration-500">
        <div className="flex flex-col items-center px-8 pt-10 pb-8 text-center">
          <div ref={markRef} className="animate-in zoom-in-75 fade-in duration-500">
            <Image src="/arena_mark.png" alt="" width={56} height={56} priority className="size-14 object-contain" />
          </div>
          <p className="mt-5 text-label text-tone-success-foreground">
            {paymentDeferred ? "Booked, payment due at the hub" : "Booked and paid"}
          </p>
          <h1 className="mt-1 text-title text-foreground">Your shipment is booked</h1>

          <div className="mt-6">
            <p className="text-meta text-muted-foreground">Shipment number</p>
            <CopyButton
              value={shipmentNumber}
              label="Shipment number"
              mono
              className="mt-1 text-display tracking-tight [&_svg]:size-4.5"
            />
          </div>

          {summary && (
            <dl className="mt-6 grid w-full grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)_minmax(0,1fr)] divide-x divide-border rounded-lg bg-muted/40 py-3 text-left ring-1 ring-border">
              <div className="min-w-0 px-4">
                <dt className="text-meta text-muted-foreground">Route</dt>
                <dd className="mt-0.5 line-clamp-2 text-label text-foreground" title={`${summary.from} to ${summary.to}`}>
                  {summary.from} <ArrowRight className="inline size-3 text-muted-foreground" /> {summary.to}
                </dd>
              </div>
              <div className="min-w-0 px-4">
                <dt className="text-meta text-muted-foreground">Service</dt>
                <dd className="mt-0.5 truncate text-label text-foreground">{summary.service ?? "Not set"}</dd>
              </div>
              <div className="min-w-0 px-4">
                <dt className="text-meta text-muted-foreground">{paymentDeferred ? "Due at the hub" : "Paid from wallet"}</dt>
                <dd className="mt-0.5 text-label text-foreground">
                  {summary.amount === null ? "Not set" : <Money amount={summary.amount} currency={summary.currency} paise={!Number.isInteger(summary.amount)} />}
                </dd>
              </div>
            </dl>
          )}

          {rewards}
        </div>

        {steps.length > 0 && (
          <div className="border-t border-border bg-muted/20 px-8 py-6">
            <h2 className="text-heading text-foreground">What happens next</h2>
            <ol className="mt-4 grid gap-5 sm:grid-cols-3">
              {steps.map((st, i) => (
                <li key={st.title}>
                  <span className="flex size-6 items-center justify-center rounded-full bg-primary-soft text-meta font-semibold text-primary-soft-foreground">
                    {i + 1}
                  </span>
                  <p className="mt-2 text-label text-foreground">{st.title}</p>
                  <p className="mt-0.5 text-meta text-muted-foreground">{st.body}</p>
                </li>
              ))}
            </ol>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-8 py-5">
          <Button variant="ghost" className="h-10" onClick={onReset}>
            <Plus className="size-4" />
            Book another
          </Button>
          <div className="flex items-center gap-2">
            <Button asChild variant="outline" className="h-10">
              <Link href={`/track?q=${encodeURIComponent(shipmentNumber)}`}>
                <MapPin className="size-4" />
                Track
              </Link>
            </Button>
            <Button asChild className="h-10 px-4">
              <Link href={`/shipments/${shipmentId}`}>
                View shipment
                <ArrowRight className="size-4" />
              </Link>
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}
