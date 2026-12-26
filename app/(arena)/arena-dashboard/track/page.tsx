import type { Metadata } from "next";
import { TrackShipmentView } from "@/components/tracking/TrackShipmentView";

export const metadata: Metadata = { title: "Track shipment" };

/**
 * Ops tracking. Same view as the tenant page; the difference is scope, decided
 * from the session inside the tracking action — Arena staff resolve a shipment
 * number belonging to any org, since answering "where is ARN…?" on the phone is
 * the whole point of this screen.
 */
export default async function ArenaTrackPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  // ?q=ARN... opens on that shipment.
  const q = (await searchParams).q;
  const initialQuery = typeof q === "string" ? q.trim().slice(0, 50) : "";
  return <TrackShipmentView key={initialQuery} initialQuery={initialQuery} />;
}
