// components/quotes/QuotesStatusBadge.tsx

import type { QuoteStatus } from "@/generated/prisma";
import { TONE_BADGE_V2, type Tone } from "@/lib/ui/tone";

const STATUS_LABEL: Record<QuoteStatus, string> = {
  DRAFT:     "Draft",
  SENT:      "Sent",
  ACCEPTED:  "Accepted",
  EXPIRED:   "Expired",
  CANCELLED: "Cancelled",
};

const STATUS_STYLES: Record<QuoteStatus, string> = {
  DRAFT:
    "bg-zinc-100 text-zinc-600 ring-1 ring-zinc-200 dark:bg-zinc-800/60 dark:text-zinc-400 dark:ring-zinc-700",
  SENT:
    "bg-blue-50 text-blue-700 ring-1 ring-blue-200 dark:bg-blue-950/50 dark:text-blue-400 dark:ring-blue-800",
  ACCEPTED:
    "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-400 dark:ring-emerald-800",
  EXPIRED:
    "bg-amber-50 text-amber-700 ring-1 ring-amber-200 dark:bg-amber-950/50 dark:text-amber-400 dark:ring-amber-800",
  CANCELLED:
    "bg-red-50 text-red-600 ring-1 ring-red-200 dark:bg-red-950/50 dark:text-red-400 dark:ring-red-800",
};

/** New look: an expired or cancelled quote is over, not a warning. */
const STATUS_TONE: Record<QuoteStatus, Tone> = {
  DRAFT: "neutral",
  SENT: "info",
  ACCEPTED: "success",
  EXPIRED: "neutral",
  CANCELLED: "neutral",
};

export default function QuoteStatusBadge({ status }: { status: QuoteStatus }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[12px] font-medium ${STATUS_STYLES[status]} v2:ring-0 ${TONE_BADGE_V2[STATUS_TONE[status]]}`}
    >
      {STATUS_LABEL[status]}
    </span>
  );
}