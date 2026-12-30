"use client";

import { useState, type MouseEvent } from "react";
import { Check, Copy } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

// ---------------------------------------------------------------------------
// Inline copy-to-clipboard control. Wrap a value (AWB, shipment number, email,
// phone) so it can be copied without re-typing. Renders the value with a copy
// affordance; shows a tick on success.
// ---------------------------------------------------------------------------

export function CopyButton({
  value,
  label,
  mono,
  className,
}: {
  value: string;
  /** What to announce in the toast, e.g. "AWB number". Defaults to "Value". */
  label?: string;
  mono?: boolean;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      toast.success(`${label ?? "Value"} copied`);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Could not copy. Please copy manually.");
    }
  }

  return (
    <button
      type="button"
      onClick={copy}
      title={`Copy ${label ?? "value"}`}
      className={cn(
        "group inline-flex max-w-full items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left transition-colors hover:bg-muted",
        className,
      )}
    >
      <span
        className={cn(
          "truncate text-foreground",
          mono && "font-mono",
        )}
      >
        {value}
      </span>
      {copied ? (
        <Check className="h-3.5 w-3.5 shrink-0 motion-safe:v2:animate-pop-in text-emerald-600 dark:text-emerald-400" />
      ) : (
        <Copy className="h-3.5 w-3.5 shrink-0 text-muted-foreground/40 transition-colors group-hover:text-muted-foreground" />
      )}
    </button>
  );
}

/**
 * Icon-only copy for a reference number shown on its own (ARN, airway bill,
 * invoice number), placed right after it. Quiet until hovered or focused, so a
 * column of numbers does not turn into a column of icons; still reachable by
 * keyboard. Stops the click there, so it can sit beside a link.
 */
export function CopyIcon({
  value,
  label,
  className,
}: {
  value: string;
  /** "Shipment number", "Airway bill", "Invoice number". */
  label: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);

  async function copy(e: MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      toast.success(`${label} copied`, { description: value });
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Could not copy. Please copy manually.");
    }
  }

  return (
    <button
      type="button"
      onClick={copy}
      aria-label={`Copy ${label.toLowerCase()} ${value}`}
      title={`Copy ${label.toLowerCase()}`}
      className={cn(
        "inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground/60 transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-1 focus-visible:outline-ring",
        className,
      )}
    >
      {copied ? (
        <Check className="size-3.5 motion-safe:v2:animate-pop-in text-tone-success-foreground" />
      ) : (
        <Copy className="size-3.5" />
      )}
    </button>
  );
}
