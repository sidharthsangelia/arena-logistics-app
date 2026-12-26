/**
 * app/(tenant)/_dashboard/v2.tsx
 *
 * The redesigned dashboard's fixed layout (docs/uiUxReview.md 7.1, decision
 * D8), shared by the page and by (tenant)/loading.tsx like parts.tsx is for the
 * current one. Everything the same for every org renders for real in both; the
 * page fills the slots with streamed values, the loading state with the
 * skeletons below, so nothing moves when data lands.
 *
 * Reading order, top to bottom, in one column so the eye never has to hunt:
 *   1. Greeting and the one primary action, Book shipment.
 *   2. One summary strip: balance, on the way, delivered, reward points.
 *   3. Needs you: what is waiting on the customer, each with its action.
 *   4. On the way: shipments in motion as a table, with the journey bar.
 *   5. Wallet activity, then quotes for Business Associates.
 *
 * An earlier version split this into two columns of differently shaped cards
 * and listed the same shipments twice (On the way and Recent bookings); it
 * read as fragmented, so it was folded into this single flow.
 */

import Link from "next/link";
import { ArrowRight, Plus, Wallet } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { TooltipProvider } from "@/components/ui/tooltip";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { cn } from "@/lib/utils";

// ─────────────────────────────────────────────────────────────────────────────
// Layout
// ─────────────────────────────────────────────────────────────────────────────

export interface DashboardV2Slots {
  /** "Good evening". Computed by the caller so page and skeleton agree. */
  greeting: string;
  greetingName: React.ReactNode;
  checklist: React.ReactNode;
  needsYou: { meta: React.ReactNode; body: React.ReactNode };
  onTheWay: { body: React.ReactNode };
  glance: {
    balance: React.ReactNode;
    onTheWay: React.ReactNode;
    delivered: React.ReactNode;
    total: React.ReactNode;
    /** Present while the rewards program is on. */
    rewards?: { value: React.ReactNode; sub: React.ReactNode };
  };
  walletActivity: { description: React.ReactNode; body: React.ReactNode };
  /** Business Associates only. Last on the page, so its absence moves nothing. */
  quotes?: { description: React.ReactNode; body: React.ReactNode };
}

export function DashboardLayoutV2(slots: DashboardV2Slots) {
  const { glance } = slots;
  return (
    // The wallet and quote rows carry tooltips, which render nothing at all
    // without a provider above them.
    <TooltipProvider delayDuration={200}>
      <PageContainer>
        <PageHeader
          title={
            <>
              {slots.greeting}, {slots.greetingName}
            </>
          }
          description="Here is what needs you, and what is on its way."
          actions={
            <>
              <Button
                variant="outline"
                size="lg"
                className="h-10 gap-2 px-4"
                asChild
              >
                <Link href="/wallet">
                  <Wallet />
                  Add money
                </Link>
              </Button>
              <Button size="lg" className="h-10 gap-2 px-4" asChild>
                <Link href="/book">
                  <Plus />
                  Book shipment
                </Link>
              </Button>
            </>
          }
        />

        {slots.checklist}

        {/* One strip of figures, evenly divided, instead of a column of boxes. */}
        <Card className="gap-0 py-0">
          <dl
            className={cn(
              "grid grid-cols-2 divide-border max-lg:gap-y-px lg:divide-x",
              glance.rewards ? "lg:grid-cols-4" : "lg:grid-cols-3",
            )}
          >
            <Figure
              label="Wallet balance"
              value={glance.balance}
              sub={<StripLink href="/wallet">View ledger</StripLink>}
            />
            <Figure
              label="On the way"
              value={glance.onTheWay}
              sub="Being prepared or in transit"
            />
            <Figure
              label="Delivered this month"
              value={glance.delivered}
              sub={glance.total}
            />
            {glance.rewards && (
              <Figure
                label="Reward points"
                value={glance.rewards.value}
                sub={glance.rewards.sub}
              />
            )}
          </dl>
        </Card>

        <DashSection title="Needs you" meta={slots.needsYou.meta}>
          <Card className="gap-0 py-0">{slots.needsYou.body}</Card>
        </DashSection>

        <DashSection
          title="On the way"
          action={<SectionLink href="/shipments">All shipments</SectionLink>}
        >
          <Card className="gap-0 py-0">
            <ShipmentTableHead />
            {slots.onTheWay.body}
          </Card>
        </DashSection>

        <DashSection
          title="Wallet activity"
          meta={slots.walletActivity.description}
          action={<SectionLink href="/wallet">Ledger</SectionLink>}
        >
          <Card className="gap-3 px-5 py-4">{slots.walletActivity.body}</Card>
        </DashSection>

        {slots.quotes && (
          <DashSection
            title="Recent quotes"
            meta={slots.quotes.description}
            action={<SectionLink href="/quotes">All quotes</SectionLink>}
          >
            <Card className="gap-3 px-5 py-4">{slots.quotes.body}</Card>
          </DashSection>
        )}
      </PageContainer>
    </TooltipProvider>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Pieces
// ─────────────────────────────────────────────────────────────────────────────

/** A titled block: heading on the left, quiet meta beside it, a link on the right. */
function DashSection({
  title,
  meta,
  action,
  children,
}: {
  title: string;
  meta?: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-3">
      <div className="flex h-6 items-center justify-between gap-4">
        <div className="flex min-w-0 items-baseline gap-2">
          <h2 className="text-heading text-foreground">{title}</h2>
          {meta && (
            <span className="truncate text-meta text-muted-foreground">
              {meta}
            </span>
          )}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function SectionLink({
  href,
  children,
}: {
  href: string;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      className="inline-flex shrink-0 items-center gap-1 text-label text-muted-foreground transition-colors hover:text-foreground"
    >
      {children}
      <ArrowRight className="size-3.5" />
    </Link>
  );
}

/** One figure in the summary strip: label, value at the title step, one meta line. */
function Figure({
  label,
  value,
  sub,
}: {
  label: string;
  value: React.ReactNode;
  sub: React.ReactNode;
}) {
  return (
    <div className="min-w-0 px-5 py-4">
      <dt className="text-meta text-muted-foreground">{label}</dt>
      <dd className="mt-1 flex h-7.5 items-center text-title tabular-nums text-foreground">
        {value}
      </dd>
      <dd className="mt-1 h-4 truncate text-meta text-muted-foreground">
        {sub}
      </dd>
    </div>
  );
}

function StripLink({
  href,
  children,
}: {
  href: string;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      className="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline"
    >
      {children}
      <ArrowRight className="size-3" />
    </Link>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// The On the way table. Static header and the row grid live here so the
// loaded rows (v2Sections.tsx) and the skeleton share one set of columns.
// ─────────────────────────────────────────────────────────────────────────────

export const SHIPMENT_TABLE_GRID =
  "grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_11rem_5.5rem_1rem] items-center gap-4 px-5";

function ShipmentTableHead() {
  return (
    <div
      className={cn(
        SHIPMENT_TABLE_GRID,
        "h-10 border-b border-border-strong text-meta font-medium text-muted-foreground",
      )}
    >
      <span>Shipment</span>
      <span>Route</span>
      <span>Status</span>
      <span className="text-right">Updated</span>
      <span />
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Row frames, shared by the loaded rows and their skeletons so heights match
// ─────────────────────────────────────────────────────────────────────────────

/** 64px row: a lead mark, two lines of text, and something on the right. */
export function DashRow({
  lead,
  title,
  sub,
  right,
  className,
  children,
}: {
  lead?: React.ReactNode;
  title: React.ReactNode;
  sub: React.ReactNode;
  right?: React.ReactNode;
  className?: string;
  /** Overlay link, placed first so the row is one click target. */
  children?: React.ReactNode;
}) {
  return (
    <li className={cn("relative flex h-16 items-center gap-4 px-5", className)}>
      {children}
      {lead}
      <div className="min-w-0 flex-1">
        <div className="h-4.5 truncate text-label text-foreground">{title}</div>
        <div className="mt-0.5 h-4 truncate text-meta text-muted-foreground">
          {sub}
        </div>
      </div>
      {right}
    </li>
  );
}

export function DashRowList({ children }: { children: React.ReactNode }) {
  return <ul className="divide-y divide-border">{children}</ul>;
}

// ─────────────────────────────────────────────────────────────────────────────
// Skeletons
// ─────────────────────────────────────────────────────────────────────────────

export function MetaSkeleton({ w = "w-16" }: { w?: string }) {
  return <Skeleton className={cn("inline-block h-3 align-middle", w)} />;
}

export function BalanceSkeleton() {
  return <Skeleton className="h-6 w-32" />;
}

export function GlanceValueSkeleton({ w = "w-10" }: { w?: string }) {
  return <Skeleton className={cn("h-6", w)} />;
}

/**
 * One row. "Needs you" holds one row's height while it loads: an account with
 * nothing waiting shows a one-row all-clear in the same space, so the common
 * case does not move anything.
 */
export function NeedsYouSkeleton() {
  return (
    <DashRowList>
      <DashRow
        lead={<Skeleton className="size-2 rounded-full" />}
        title={<Skeleton className="mt-0.5 h-3.5 w-56" />}
        sub={<Skeleton className="mt-0.5 h-3 w-40" />}
        right={<Skeleton className="h-8 w-24 rounded-lg" />}
      />
    </DashRowList>
  );
}

export function OnTheWaySkeleton({ rows }: { rows: number }) {
  return (
    <ul className="divide-y divide-border">
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className={cn(SHIPMENT_TABLE_GRID, "h-14")}>
          <div className="flex h-4.5 items-center">
            <Skeleton className="h-3.5 w-32" />
          </div>
          <div className="flex h-4.5 items-center">
            <Skeleton className="h-3.5 w-40" />
          </div>
          <div className="flex flex-col gap-1">
            <div className="flex h-5 items-center">
              <Skeleton className="h-3.5 w-24" />
            </div>
            <Skeleton className="h-1 w-20" />
          </div>
          <div className="flex justify-end">
            <Skeleton className="h-3 w-14" />
          </div>
          <span />
        </li>
      ))}
    </ul>
  );
}
