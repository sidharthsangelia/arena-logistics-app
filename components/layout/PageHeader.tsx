import { cn } from "@/lib/utils";

// ---------------------------------------------------------------------------
// PageHeader: how every page starts (docs/uiUxReview.md 6).
//
// One title at the `title` step, an optional line saying what the page is for,
// an optional meta row (counts, last updated), and the page's actions on the
// right. At most one of those actions should be a primary button; the rest are
// outline or ghost. The breadcrumb stays in the top bar, not here.
//
// Replaces the seventeen hand-rolled <h1> styles one page at a time (Phase 2).
// ---------------------------------------------------------------------------

export function PageHeader({
  title,
  description,
  meta,
  actions,
  className,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  /** Small line under the description: counts, freshness. Use `meta` sized text. */
  meta?: React.ReactNode;
  /** Right-hand buttons. One primary at most. */
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <header
      className={cn(
        "flex flex-wrap items-start justify-between gap-x-6 gap-y-4",
        className,
      )}
    >
      <div className="min-w-0 space-y-1">
        <h1 className="text-title text-foreground">{title}</h1>
        {description && (
          <p className="max-w-prose text-body text-muted-foreground">{description}</p>
        )}
        {meta && <div className="text-meta text-subtle-foreground">{meta}</div>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}
