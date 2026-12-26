import { TrackResultV2Skeleton } from "@/components/tracking/TrackResultV2";

import { PublicTrackFrame, PublicTrackHeading } from "./frame";

/** The frame and heading are fixed; only the answer from the carrier waits. */
export default function PublicTrackLoading() {
  return (
    <PublicTrackFrame>
      <PublicTrackHeading />
      <TrackResultV2Skeleton />
    </PublicTrackFrame>
  );
}
