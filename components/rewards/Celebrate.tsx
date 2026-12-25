"use client";

/**
 * components/rewards/Celebrate.tsx
 *
 * One short confetti burst (rewardsSystem.md 18.4) for a tier up, milestone,
 * welcome or anniversary bonus, the first time the customer opens Rewards
 * after it. Remembered per browser by the moment's id, so it fires once.
 * Nothing at all for people who ask for reduced motion.
 */

import { useEffect } from "react";
import { toast } from "sonner";

import { celebrate } from "@/lib/celebrate";

const STORAGE_KEY = "arena.rewards.celebrated";

export function Celebrate({ moment }: { moment: { id: string; title: string } | null }) {
  useEffect(() => {
    if (!moment) return;
    try {
      if (window.localStorage.getItem(STORAGE_KEY) === moment.id) return;
      window.localStorage.setItem(STORAGE_KEY, moment.id);
    } catch {
      return; // storage blocked: better no confetti than confetti every visit
    }
    toast.success(moment.title);
    celebrate("party");
  }, [moment]);
  return null;
}
