import type { Metadata } from "next";
import { TrackShipmentView } from "@/components/tracking/TrackShipmentView";

export const metadata: Metadata = { title: "Track shipment" };

/**
 * Tenant tracking. The view is shared with the Arena dashboard; what differs is
 * only who is asking, which the tracking action reads from the session — a
 * tenant resolves Arena shipment numbers within their own org, and carrier AWBs
 * openly. See actions/tracking/tracking.actions.ts.
 */
export default async function TrackPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  // ?q=ARN... opens on that shipment: the shipment page's Track button.
  const q = (await searchParams).q;
  const initialQuery = typeof q === "string" ? q.trim().slice(0, 50) : "";
  return <TrackShipmentView key={initialQuery} initialQuery={initialQuery} />;
}
