import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { TrackResultV2 } from "@/components/tracking/TrackResultV2";
import { getPublicTracking } from "@/lib/tracking/publicTrack";

import { PublicTrackFrame, PublicTrackHeading } from "./frame";

/**
 * The shareable tracking page a customer sends to their receiver
 * (lib/tracking/shareLink.ts). Public: listed in proxy.ts, no Clerk session.
 * Shows where the parcel is and nothing about the sender's account
 * (lib/tracking/publicTrack.ts).
 */

export const metadata: Metadata = {
  title: "Shipment tracking",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function PublicTrackPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const tracking = await getPublicTracking(code);
  if (!tracking) notFound();

  return (
    <PublicTrackFrame>
      <PublicTrackHeading />
      <TrackResultV2 result={tracking.result} />
    </PublicTrackFrame>
  );
}
