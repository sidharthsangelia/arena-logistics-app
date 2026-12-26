"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, CircleHelp } from "lucide-react";

import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { getHelpArticleAction } from "@/actions/help/help.action";
import { helpBase, linkContextFor } from "@/lib/help/links";
import { scopeOfPath } from "@/lib/help/routes";
import { SUPPORT_EMAIL } from "@/lib/help/types";
import { cn } from "@/lib/utils";

import { HelpBlocks } from "./HelpBlocks";

/**
 * A "?" beside a tricky step (KYC, customs category, chargeable weight, door
 * pickup) that opens its guide in a side sheet, so the customer reads it
 * without leaving the half-filled form (docs/uiUxReview.md 8, item 11).
 *
 *   <HelpHint slug="customs-categories" label="Which one do I pick?" />
 *
 * Without `label` it is a bare icon with an accessible name. The guide loads
 * only when opened, and once per session.
 */
export function HelpHint({
  slug,
  label,
  title = "How this works",
  className,
}: {
  /** A guide in lib/help/content. */
  slug: string;
  /** Visible text after the icon. Leave out for icon only. */
  label?: string;
  /** Accessible name and tooltip when there is no label. */
  title?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const { scope } = scopeOfPath(pathname);

  const help = useQuery({
    queryKey: ["help-article", slug],
    queryFn: () => getHelpArticleAction(slug),
    enabled: open,
    staleTime: Infinity,
  });
  const article = help.data?.article ?? null;
  const close = () => setOpen(false);
  const base = helpBase(scope);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={label ? undefined : title}
        title={label ? undefined : title}
        className={cn(
          "inline-flex shrink-0 items-center gap-1 rounded-md text-xs font-medium text-muted-foreground transition-colors hover:text-primary focus-visible:outline-1 focus-visible:outline-ring v2:text-meta",
          label ? "px-1 py-0.5" : "size-5 justify-center",
          className,
        )}
      >
        <CircleHelp className="size-3.5" aria-hidden />
        {label}
      </button>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" className="w-full gap-0 data-[side=right]:sm:max-w-xl">
          <SheetHeader className="border-b">
            {help.isPending ? (
              <>
                <SheetTitle className="sr-only">Loading help</SheetTitle>
                <Skeleton className="h-5 w-2/3" />
                <Skeleton className="h-4 w-full" />
              </>
            ) : article ? (
              <>
                <SheetTitle>{article.title}</SheetTitle>
                <SheetDescription>{article.summary}</SheetDescription>
              </>
            ) : (
              <>
                <SheetTitle>Help</SheetTitle>
                <SheetDescription>This guide is not available right now.</SheetDescription>
              </>
            )}
          </SheetHeader>

          <div className="flex-1 overflow-y-auto p-4">
            {help.isPending ? (
              <div className="space-y-3">
                {Array.from({ length: 6 }).map((_, i) => (
                  <Skeleton key={i} className="h-4" style={{ width: `${95 - (i % 3) * 12}%` }} />
                ))}
              </div>
            ) : article && help.data ? (
              <HelpBlocks
                blocks={article.blocks}
                audience={help.data.audience}
                ctx={{ ...linkContextFor(article, help.data.audience, scope), onNavigate: close }}
              />
            ) : (
              <p className="text-sm text-muted-foreground">
                Email {SUPPORT_EMAIL} and we will help directly.
              </p>
            )}
          </div>

          {article && (
            <div className="border-t p-4">
              <Link
                href={`${base}/help/${article.slug}`}
                target="_blank"
                className="inline-flex items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline"
              >
                Open the full guide in a new tab
                <ArrowRight className="size-3.5" />
              </Link>
            </div>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}
