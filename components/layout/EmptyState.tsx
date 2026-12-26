import { cn } from "@/lib/utils";

// ---------------------------------------------------------------------------
// EmptyState: what a place is for, and how to fill it (docs/uiUxReview.md 6).
//
// Replaces the grey Inbox icon over "No X yet" that every list draws today.
// Write the title as what the place is for in the customer's words ("Your
// shipments will show up here"), the description as how to get the first one,
// and give one primary action. A help link can sit beside it as `secondary`.
//
// No illustration by design. An icon is allowed but optional and small.
// ---------------------------------------------------------------------------

export function EmptyState({
  title,
  description,
  action,
  secondary,
  icon: Icon,
  compact = false,
  className,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  /** The one primary action. */
  action?: React.ReactNode;
  /** A quieter link, usually to the matching help article. */
  secondary?: React.ReactNode;
  icon?: React.ComponentType<{ className?: string }>;
  /** Less padding, for an empty card or a panel rather than a whole page. */
  compact?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center text-center",
        compact ? "gap-3 px-6 py-8" : "gap-4 px-6 py-16",
        className,
      )}
    >
      {Icon && (
        <div className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <Icon className="size-5" />
        </div>
      )}
      <div className="max-w-sm space-y-1">
        <p className="text-heading text-foreground">{title}</p>
        {description && <p className="text-body text-muted-foreground">{description}</p>}
      </div>
      {(action || secondary) && (
        <div className="flex flex-wrap items-center justify-center gap-3">
          {action}
          {secondary}
        </div>
      )}
    </div>
  );
}
