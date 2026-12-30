import Image from "next/image";

import { cn } from "@/lib/utils";

/** The emblem with "Arena Cargo / and Logistics", for screens outside the app shell. */
export function BrandLockup({ className }: { className?: string }) {
  return (
    <div className={cn("flex items-center gap-3", className)}>
      <Image
        src="/arena_mark.png"
        alt=""
        width={40}
        height={40}
        priority
        className="size-10 shrink-0 object-contain"
      />
      <div className="leading-tight">
        <p className="text-sm font-semibold tracking-tight text-foreground">Arena Cargo</p>
        <p className="text-xs text-muted-foreground">and Logistics</p>
      </div>
    </div>
  );
}
