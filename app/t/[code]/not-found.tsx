import { PublicTrackFrame } from "./frame";

/** Same reply for a forged link, a mistyped one and a shipment not yet booked. */
export default function PublicTrackNotFound() {
  return (
    <PublicTrackFrame>
      <div className="rounded-xl bg-card p-6 shadow-raised ring-1 ring-border">
        <h1 className="text-lead text-foreground">This tracking link does not work</h1>
        <p className="mt-2 max-w-prose text-body text-muted-foreground">
          The link may be incomplete, or the shipment is not ready to track yet. Ask the sender to copy the
          link again from their shipment page.
        </p>
      </div>
    </PublicTrackFrame>
  );
}
