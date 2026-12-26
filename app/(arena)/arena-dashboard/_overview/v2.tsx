import { Suspense } from "react";
import Link from "next/link";
import { ArrowRight, ChevronRight } from "lucide-react";

import { EmptyState } from "@/components/layout/EmptyState";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Money, Num } from "@/components/ui/money";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusPill } from "@/components/ui/status-pill";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { ShipmentMode } from "@/generated/prisma";
import { isLate, QUEUE_RULES, QUEUE_STATUSES, sortQueue, waitLabel } from "@/lib/ops/queue";
import { getOpsQueue } from "@/lib/ops/queue.server";
import { getArenaDashboardStats } from "@/lib/services/arenaDashboard.service";
import { exactIst } from "@/lib/ui/relativeTime";
import { cn } from "@/lib/utils";
import { getArenaAuth } from "@/utils/arena-auth";
import { formatDate } from "@/utils/format";
import { SHIPMENT_JOURNEY_STEP, SHIPMENT_JOURNEY_STEPS, STATUS_CONFIG } from "@/utils/statusConfigColors";

// ---------------------------------------------------------------------------
// The ops overview in the new look (docs/uiUxReview.md 7.10).
//
// Opens on the work: the bookings waiting on Arena, longest overdue first, each
// saying what it waits for. Figures come after it and stay quiet. Colour is
// spent only on a wait that has gone on too long.
//
// Two streams, because they are two cached reads: the queue, and the platform
// aggregate that feeds everything else. Titles and labels never wait for either.
// ---------------------------------------------------------------------------

const QUEUE_LENGTH = 8;
const BOOKINGS = "/arena-dashboard/bookings";

function bookingHref(id: string, mode: ShipmentMode) {
  return mode === "DOMESTIC" ? `/arena-dashboard/domestic-bookings/${id}` : `${BOOKINGS}/${id}`;
}

export function ArenaOverviewV2({ todayLabel }: { todayLabel: string }) {
  return (
    <PageContainer width="wide">
      <PageHeader title="Overview" description={todayLabel} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <section className="space-y-3 lg:col-span-2" aria-labelledby="queue-title">
          <Suspense fallback={<QueueSkeleton />}>
            <Queue />
          </Suspense>
        </section>
        <section className="space-y-3" aria-labelledby="review-title">
          <div className="flex h-8 items-center">
            <h2 id="review-title" className="text-heading">Also needs a look</h2>
          </div>
          <Suspense fallback={<ReviewSkeleton />}>
            <Review />
          </Suspense>
        </section>
      </div>

      <Suspense fallback={<StatsSkeleton />}>
        <Stats />
      </Suspense>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <section className="space-y-3 lg:col-span-2">
          <SectionTitle title="Latest bookings" href={BOOKINGS} />
          <Suspense fallback={<RowsSkeleton rows={8} />}>
            <LatestBookings />
          </Suspense>
        </section>
        <section className="space-y-3">
          <SectionTitle title="Busiest customers, 30 days" href="/arena-dashboard/accounts" />
          <Suspense fallback={<RowsSkeleton rows={5} />}>
            <BusiestCustomers />
          </Suspense>
        </section>
      </div>
    </PageContainer>
  );
}

function SectionTitle({ title, href }: { title: string; href: string }) {
  return (
    <div className="flex h-8 items-center justify-between gap-3">
      <h2 className="text-heading">{title}</h2>
      <Button variant="ghost" size="sm" asChild>
        <Link href={href}>
          View all
          <ArrowRight className="size-3.5" />
        </Link>
      </Button>
    </div>
  );
}

// ── The queue ───────────────────────────────────────────────────────────────

const QUEUE_ROW = "flex min-h-16 items-center gap-4 px-4 py-3";

function QueueHeading({ detail }: { detail: React.ReactNode }) {
  return (
    <div className="flex h-8 items-center gap-3">
      <h2 id="queue-title" className="text-lead font-semibold">Waiting on us</h2>
      <span className="text-body text-muted-foreground">{detail}</span>
    </div>
  );
}

async function Queue() {
  const { rows, total } = await getOpsQueue();
  const now = new Date();
  const sorted = sortQueue(rows, now);
  const lateCount = sorted.filter((r) => isLate(r.status, r.sinceIso, now)).length;
  const shown = sorted.slice(0, QUEUE_LENGTH);
  // The two booking lists are separate pages, so "see all" is two links.
  const statusFilter = `?status=${QUEUE_STATUSES.join(",")}`;
  const domestic = rows.filter((r) => r.mode === "DOMESTIC").length;
  const international = rows.length - domestic;

  if (total === 0) {
    return (
      <>
        <QueueHeading detail="0 bookings" />
        <Card className="py-0">
          <EmptyState
            title="Nothing is waiting"
            description="New bookings, holds and missing papers show up here the moment they need someone."
          />
        </Card>
      </>
    );
  }

  return (
    <>
      <QueueHeading
        detail={
          <>
            {total} {total === 1 ? "booking" : "bookings"}
            {lateCount > 0 && (
              <span className="font-medium text-tone-danger-foreground">, {lateCount} running late</span>
            )}
          </>
        }
      />
      <Card className="gap-0 overflow-hidden py-0">
        <ul className="stagger-in divide-y">
          {shown.map((row) => {
            const late = isLate(row.status, row.sinceIso, now);
            const cfg = STATUS_CONFIG[row.status];
            return (
              <li key={row.id}>
                <Link
                  href={bookingHref(row.id, row.mode)}
                  className={cn(
                    QUEUE_ROW,
                    "group outline-none transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  )}
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-body font-medium">
                      {row.orgName}
                      {row.clientName && (
                        <span className="font-normal text-muted-foreground"> for {row.clientName}</span>
                      )}
                    </p>
                    <p className="truncate text-meta text-muted-foreground">
                      <span className="font-mono">{row.shipmentNumber}</span>
                      <span className="mx-1.5" aria-hidden>·</span>
                      {row.pickupCity ?? "Unknown"} to {row.deliveryCity ?? "Unknown"}
                    </p>
                  </div>
                  <div className="hidden w-52 shrink-0 sm:block">
                    <StatusPill tone={cfg.tone} label={cfg.label} />
                    <p className="truncate text-meta text-muted-foreground">
                      {QUEUE_RULES[row.status].waitingFor}
                    </p>
                  </div>
                  <p
                    title={`Since ${exactIst(row.sinceIso)}`}
                    className={cn(
                      "w-16 shrink-0 text-right text-label tabular-nums",
                      late ? "font-semibold text-tone-danger-foreground" : "text-muted-foreground",
                    )}
                  >
                    {waitLabel(row.sinceIso, now)}
                    {late && <span className="sr-only"> (running late)</span>}
                  </p>
                  <ChevronRight
                    aria-hidden
                    className="size-4 shrink-0 text-muted-foreground transition-transform motion-safe:group-hover:translate-x-0.5"
                  />
                </Link>
              </li>
            );
          })}
        </ul>
        {total > shown.length && (
          <p className="flex flex-wrap gap-x-5 gap-y-1 border-t px-4 py-3 text-label">
            {international > 0 && (
              <Link href={`${BOOKINGS}${statusFilter}`} className="text-primary hover:underline">
                All {international} international
              </Link>
            )}
            {domestic > 0 && (
              <Link
                href={`/arena-dashboard/domestic-bookings${statusFilter}`}
                className="text-primary hover:underline"
              >
                All {domestic} domestic
              </Link>
            )}
          </p>
        )}
      </Card>
    </>
  );
}

function QueueSkeleton() {
  return (
    <>
      <QueueHeading detail={<Skeleton className="inline-block h-3.5 w-24 align-middle" />} />
      <Card className="gap-0 overflow-hidden py-0">
        <div className="divide-y">
          {Array.from({ length: QUEUE_LENGTH }, (_, i) => (
            <div key={i} className={QUEUE_ROW}>
              <div className="flex-1 space-y-2">
                <Skeleton className="h-3.5 w-40" />
                <Skeleton className="h-3 w-56 max-w-full" />
              </div>
              <div className="hidden w-52 shrink-0 space-y-2 sm:block">
                <Skeleton className="h-3.5 w-20" />
                <Skeleton className="h-3 w-36" />
              </div>
              <Skeleton className="h-3.5 w-10" />
              <span className="size-4 shrink-0" />
            </div>
          ))}
        </div>
      </Card>
    </>
  );
}

// ── Everything else that needs a decision ───────────────────────────────────

const REVIEW_ROW = "flex h-12 items-center justify-between gap-3 px-4";

const REVIEW_ITEMS = [
  { key: "pendingBaCount", label: "Associate applications", href: "/arena-dashboard/business-associates" },
  { key: "unverifiedKycCount", label: "KYC papers to verify", href: "/arena-dashboard/document-vault" },
  { key: "stagedRateVersionsCount", label: "Rate cards not yet live", href: "/arena-dashboard/domestic-rates-old" },
  {
    key: "lowWalletOrgsCount",
    label: "Customers low on balance",
    href: "/arena-dashboard/wallets?tab=organisations&balance=low",
    adminOnly: true,
  },
] as const;

async function reviewItems() {
  const { isArenaAdmin } = await getArenaAuth();
  return REVIEW_ITEMS.filter((item) => !("adminOnly" in item) || isArenaAdmin);
}

async function Review() {
  const [stats, items] = await Promise.all([getArenaDashboardStats(), reviewItems()]);
  return (
    <Card className="gap-0 overflow-hidden py-0">
      <ul className="divide-y">
        {items.map((item) => {
          const count = stats[item.key];
          return (
            <li key={item.key}>
              <Link
                href={item.href}
                className={cn(
                  REVIEW_ROW,
                  "outline-none transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                )}
              >
                <span className={cn("text-body", count === 0 && "text-muted-foreground")}>{item.label}</span>
                <span
                  className={cn(
                    "text-label tabular-nums",
                    count > 0 ? "font-semibold" : "font-normal text-muted-foreground",
                  )}
                >
                  {count}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

async function ReviewSkeleton() {
  const items = await reviewItems();
  return (
    <Card className="gap-0 overflow-hidden py-0">
      <ul className="divide-y">
        {items.map((item) => (
          <li key={item.key} className={REVIEW_ROW}>
            <span className="text-body text-muted-foreground">{item.label}</span>
            <Skeleton className="h-3.5 w-5" />
          </li>
        ))}
      </ul>
    </Card>
  );
}

// ── Figures ─────────────────────────────────────────────────────────────────

function Figure({ label, value, detail }: { label: string; value: React.ReactNode; detail: React.ReactNode }) {
  return (
    <div className="space-y-1 p-5">
      <dt className="text-label text-muted-foreground">{label}</dt>
      <dd className="text-title tabular-nums">{value}</dd>
      <dd className="text-meta text-muted-foreground">{detail}</dd>
    </div>
  );
}

const FIGURES = ["Shipments", "Delivered this month", "Average transit", "Active customers"] as const;
const REVENUE = "Estimated earnings";

function StatStrip({ admin, children }: { admin: boolean; children: React.ReactNode }) {
  return (
    <dl
      className={cn(
        "stat-strip grid grid-cols-2",
        admin ? "lg:grid-cols-5 [&>:last-child]:col-span-2 lg:[&>:last-child]:col-span-1" : "lg:grid-cols-4",
      )}
    >
      {children}
    </dl>
  );
}

async function Stats() {
  const [s, { isArenaAdmin }] = await Promise.all([getArenaDashboardStats(), getArenaAuth()]);
  return (
    <StatStrip admin={isArenaAdmin}>
      <Figure label={FIGURES[0]} value={<Num value={s.totalShipments} />} detail={`${s.activeShipmentsCount} on the move`} />
      <Figure
        label={FIGURES[1]}
        value={<Num value={s.deliveredThisMonth} />}
        detail={`${s.successRate.toFixed(1)}% of all bookings delivered`}
      />
      <Figure
        label={FIGURES[2]}
        value={s.avgTransitDays === null ? "None yet" : <Num value={s.avgTransitDays} unit="days" maximumFractionDigits={1} />}
        detail="Booked to delivered, 90 days"
      />
      <Figure label={FIGURES[3]} value={<Num value={s.activeOrgCount} />} detail={`Of ${s.totalOrgsCount}, booked in 30 days`} />
      {isArenaAdmin && (
        <Figure
          label={REVENUE}
          value={
            s.revenueByCurrency.length === 0 ? (
              <Money amount={0} />
            ) : (
              <span className="flex flex-wrap gap-x-2">
                {s.revenueByCurrency.map(([currency, amount]) => (
                  <Money key={currency} amount={amount} currency={currency} />
                ))}
              </span>
            )
          }
          detail={`Markup on ${s.revenueEligibleCount} ${s.revenueEligibleCount === 1 ? "booking" : "bookings"} this month`}
        />
      )}
    </StatStrip>
  );
}

async function StatsSkeleton() {
  const { isArenaAdmin } = await getArenaAuth();
  const labels = isArenaAdmin ? [...FIGURES, REVENUE] : FIGURES;
  return (
    <StatStrip admin={isArenaAdmin}>
      {labels.map((label) => (
        <Figure
          key={label}
          label={label}
          value={<Skeleton className="inline-block h-6 w-16 align-middle" />}
          detail={<Skeleton className="inline-block h-3 w-28 align-middle" />}
        />
      ))}
    </StatStrip>
  );
}

// ── Lists ───────────────────────────────────────────────────────────────────

async function LatestBookings() {
  const { recentShipments } = await getArenaDashboardStats();
  if (recentShipments.length === 0) {
    return (
      <Card className="py-0">
        <EmptyState compact title="No bookings yet" description="The newest ones will be listed here." />
      </Card>
    );
  }
  return (
    <Card className="gap-0 overflow-hidden py-0">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="pl-4">Customer</TableHead>
            <TableHead className="hidden md:table-cell">Route</TableHead>
            <TableHead className="hidden xl:table-cell">Vendor</TableHead>
            <TableHead className="text-right">Freight</TableHead>
            <TableHead className="pr-4">Status</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {recentShipments.map((s) => {
            const cfg = STATUS_CONFIG[s.status];
            return (
              <TableRow key={s.id} className="relative h-14">
                <TableCell className="max-w-56 pl-4">
                  <Link
                    href={bookingHref(s.id, s.mode)}
                    className="block truncate rounded-sm text-body font-medium outline-none after:absolute after:inset-0 focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {s.orgName}
                  </Link>
                  <p className="truncate text-meta text-muted-foreground">{s.clientName ?? "Own shipment"}</p>
                </TableCell>
                <TableCell className="hidden text-body text-muted-foreground md:table-cell">
                  {s.pickupCity ?? "Unknown"} to {s.deliveryCity ?? "Unknown"}
                </TableCell>
                <TableCell className="hidden text-body text-muted-foreground xl:table-cell">
                  {s.selectedVendorName ?? "Not chosen"}
                </TableCell>
                <TableCell className="text-right text-body font-medium">
                  <Money amount={s.quotedTotal} currency={s.currency} />
                </TableCell>
                <TableCell className="pr-4">
                  <StatusPill
                    tone={cfg.tone}
                    label={cfg.label}
                    step={SHIPMENT_JOURNEY_STEP[s.status]}
                    steps={SHIPMENT_JOURNEY_STEPS}
                  />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </Card>
  );
}

async function BusiestCustomers() {
  const [{ topOrgs, activeRateVersions }, { isArenaAdmin }] = await Promise.all([
    getArenaDashboardStats(),
    getArenaAuth(),
  ]);
  return (
    <Card className="gap-0 overflow-hidden py-0">
      {topOrgs.length === 0 ? (
        <EmptyState compact title="No bookings in 30 days" description="Your busiest customers will be ranked here." />
      ) : (
        <ol className="divide-y">
          {topOrgs.map((org) => (
            <li key={org.id}>
              <Link
                href={`/arena-dashboard/accounts/${org.id}`}
                className="flex h-14 items-center justify-between gap-3 px-4 outline-none transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <span className="min-w-0">
                  <span className="block truncate text-body font-medium">{org.name}</span>
                  <span className="block text-meta text-muted-foreground">
                    {org.isBusinessAssociate ? "Business associate" : "Customer"}
                    {/* Markup is what Arena makes on this org, so admins only. */}
                    {isArenaAdmin && `, ${org.markupPercent.toFixed(1)}% markup`}
                  </span>
                </span>
                <Num className="text-label" value={org.bookings30d} />
              </Link>
            </li>
          ))}
        </ol>
      )}
      {activeRateVersions.length > 0 && (
        <p className="border-t px-4 py-3 text-meta text-muted-foreground">
          Live rate cards:{" "}
          {activeRateVersions.map((v) => `${v.vendor} since ${formatDate(v.effectiveFromIso)}`).join(", ")}
        </p>
      )}
    </Card>
  );
}

function RowsSkeleton({ rows }: { rows: number }) {
  return (
    <Card className="gap-0 overflow-hidden py-0">
      <div className="divide-y">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex h-14 items-center justify-between gap-4 px-4">
            <div className="space-y-2">
              <Skeleton className="h-3.5 w-36" />
              <Skeleton className="h-3 w-24" />
            </div>
            <Skeleton className="h-3.5 w-14" />
          </div>
        ))}
      </div>
    </Card>
  );
}
