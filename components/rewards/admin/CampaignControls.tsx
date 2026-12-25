"use client";

/**
 * Pause or switch on a campaign. Switching on re-verifies through Clerk;
 * pausing does not, so a campaign can be stopped the moment it goes wrong.
 */

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { useReverification } from "@clerk/nextjs";
import { isReverificationCancelledError } from "@clerk/nextjs/errors";
import { Loader2, Pause, Play } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { setCampaignActiveAction } from "@/actions/rewards/adminCampaigns.action";

export function CampaignActiveToggle({ campaignId, isActive, ended }: { campaignId: string; isActive: boolean; ended: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const setActive = useReverification(setCampaignActiveAction);

  return (
    <Button
      variant={isActive ? "outline" : "default"}
      size="sm"
      disabled={pending || ended}
      onClick={() =>
        start(async () => {
          try {
            const result = await setActive(campaignId, !isActive);
            if (!result.ok) toast.error(result.message);
            else toast.success(isActive ? "Campaign paused" : "Campaign switched on");
            router.refresh();
          } catch (error) {
            if (!isReverificationCancelledError(error)) toast.error("Could not change the campaign.");
          }
        })
      }
    >
      {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : isActive ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
      {isActive ? "Pause" : "Switch on"}
    </Button>
  );
}
