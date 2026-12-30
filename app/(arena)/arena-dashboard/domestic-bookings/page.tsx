import type { Metadata } from "next";
import { Suspense } from "react";
import { AlertCircle, Banknote, Clock, Package } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import {
  DomesticCourierStatus,
  ShipmentMode,
  ShipmentStatus,
} from "@/generated/prisma";
import { prisma } from "@/utils/db";
import {
  DEFAULT_PAGE_SIZE,
  PAGE_SIZE_OPTIONS,
  SORTABLE_FIELDS,
  getShipmentStatusCounts,
  getShipmentsPage,
  type ShipmentSortField,
} from "@/queries/shipments";

import StatCard from "@/components/StatCard";
import { ShipmentsTable } from "@/components/shipments/ShipmentsTable";
import { DataTableSkeleton } from "@/components/data-table/DataTableSkeleton";
import {
  DOMESTIC_STAT_TILES,
  ShipmentStatsSkeleton,
  TotalBadgeSkeleton,
} from "@/components/shipments/ShipmentListSkeletons";

export const metadata: Metadata = { title: "Domestic bookings" };

// ---------------------------------------------------------------------------
// Domestic bookings — the ops queue for India → India courier shipments.
//
// A deliberate twin of /arena-dashboard/bookings rather than a tab on it. The
// two lists share a table and a query, but the work behind each row is
// different enough that mixing them costs ops time: an export row leads to
// customs paperwork, an AWB and a door-to-hub leg, a domestic row leads to a
// courier push, an e-way bill and possibly a cash collection. The rows live in
// ONE table (Shipment.mode) — it is only the view that is split.
// ---------------------------------------------------------------------------

type RawSearchParams = Record<string, string | string[] | undefined>;

function parseSearchParams(sp: RawSearchParams) {
  const pageRaw = Number(sp.page);
  const page =
    Number.isFinite(pageRaw) && pageRaw > 0 ? Math.floor(pageRaw) : 1;

  const pageSizeRaw = Number(sp.pageSize);
  const pageSize = (PAGE_SIZE_OPTIONS as readonly number[]).includes(pageSizeRaw)
    ? pageSizeRaw
    : DEFAULT_PAGE_SIZE;

  const sortField: ShipmentSortField = SORTABLE_FIELDS.includes(
    sp.sort as ShipmentSortField,
  )
    ? (sp.sort as ShipmentSortField)
    : "createdAt";

  const sortDir: "asc" | "desc" = sp.dir === "asc" ? "asc" : "desc";

  const validStatuses = new Set(Object.values(ShipmentStatus));
  const statuses =
    typeof sp.status === "string" && sp.status.length > 0
      ? (sp.status
          .split(",")
          .filter((s) => validStatuses.has(s as ShipmentStatus)) as ShipmentStatus[])
      : undefined;

  const query = typeof sp.q === "string" ? sp.q : undefined;

  return { page, pageSize, sortField, sortDir, statuses, query };
}

/**
 * How many live domestic bookings still have no waybill, how many of those the
 * courier refused outright, and how many are carrying a cash collection. All
 * three are questions ops opens this page to answer, and none exists on the
 * international list.
 *
 * "Awaiting" counts the absence of an AWB rather than the absence of an order,
 * because since the booking became automatic an order existing is not the
 * milestone — a waybill in the customer's hands is.
 */
async function getDomesticOpsCounts() {
  const [awaitingAwb, failedCourier, codOpen] = await Promise.all([
    prisma.shipment.count({
      where: {
        mode: ShipmentMode.DOMESTIC,
        domesticAwbNumber: null,
        status: {
          in: [ShipmentStatus.BOOKED, ShipmentStatus.PROCESSING],
        },
      },
    }),
    prisma.shipment.count({
      where: {
        mode: ShipmentMode.DOMESTIC,
        domesticCourierStatus: DomesticCourierStatus.FAILED,
        status: {
          in: [ShipmentStatus.BOOKED, ShipmentStatus.PROCESSING],
        },
      },
    }),
    prisma.shipment.count({
      where: {
        mode: ShipmentMode.DOMESTIC,
        codEnabled: true,
        status: { notIn: [ShipmentStatus.DELIVERED, ShipmentStatus.CANCELLED] },
      },
    }),
  ]);

  return { awaitingAwb, failedCourier, codOpen };
}

export default async function ArenaDomesticBookingsPage({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const sp = await searchParams;
  const params = parseSearchParams(sp);

  return (
    <div className="mx-auto max-w-screen-2xl px-6 py-8 space-y-6 v2:max-w-none v2:lg:px-8">
      {/* ── Header ── */}
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground v2:text-title v2:font-semibold v2:tracking-[-0.015em]">
            Domestic bookings
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            India to India courier shipments. No customs, no AWB. What these
            need is a courier push and, where the value crosses ₹50,000, an
            e-way bill on file.
          </p>
        </div>
        <Suspense fallback={<TotalBadgeSkeleton />}>
          <TotalBadge />
        </Suspense>
      </div>

      {/* ── Summary stats (unfiltered — always the full picture) ──
          Three ops counts and a status rollup, which is four counting queries
          against the shipment table. The table beside them is a different four,
          so the two wait separately rather than the counters holding up the rows
          ops actually came to work through. */}
      <Suspense fallback={<ShipmentStatsSkeleton tiles={DOMESTIC_STAT_TILES} />}>
        <StatsSection />
      </Suspense>

      {/* ── Table ── */}
      <Suspense fallback={<DataTableSkeleton columns={9} rows={10} withToolbar />}>
        <TableSection params={params} />
      </Suspense>
    </div>
  );
}

async function StatsSection() {
  const [statusCounts, opsCounts] = await Promise.all([
    getShipmentStatusCounts(false, ShipmentMode.DOMESTIC),
    getDomesticOpsCounts(),
  ]);

  const needsAttention =
    (statusCounts.DOCUMENTS_PENDING ?? 0) + (statusCounts.ON_HOLD ?? 0);

  return (
    <div className="stat-strip grid grid-cols-2 gap-3 sm:grid-cols-4">
      <StatCard
        label="Awaiting AWB"
        value={opsCounts.awaitingAwb}
        icon={Clock}
        sub={
          opsCounts.failedCourier > 0
            ? `${opsCounts.failedCourier} the courier refused`
            : "Usually clears in a minute"
        }
      />
      <StatCard
        label="In transit"
        value={statusCounts.IN_TRANSIT ?? 0}
        icon={Package}
      />
      <StatCard
        label="Cash on delivery"
        value={opsCounts.codOpen}
        icon={Banknote}
        sub="Collection pending"
      />
      <StatCard
        label="Needs attention"
        value={needsAttention}
        icon={AlertCircle}
        sub="Hold / docs"
      />
    </div>
  );
}

async function TotalBadge() {
  const statusCounts = await getShipmentStatusCounts(
    false,
    ShipmentMode.DOMESTIC,
  );
  const totalAll = Object.values(statusCounts).reduce(
    (sum, n) => sum + (n ?? 0),
    0,
  );

  return (
    <Badge variant="outline" className="mt-1 font-mono">
      {totalAll} total
    </Badge>
  );
}

async function TableSection({
  params,
}: {
  params: ReturnType<typeof parseSearchParams>;
}) {
  const [{ rows, totalRows, pageCount }, statusCounts] = await Promise.all([
    getShipmentsPage({ ...params, mode: ShipmentMode.DOMESTIC }),
    getShipmentStatusCounts(false, ShipmentMode.DOMESTIC),
  ]);

  return (
    <ShipmentsTable
      data={rows}
      page={params.page}
      pageSize={params.pageSize}
      totalRows={totalRows}
      pageCount={pageCount}
      sortField={params.sortField}
      sortDir={params.sortDir}
      statuses={params.statuses ?? []}
      query={params.query ?? ""}
      statusCounts={statusCounts}
    />
  );
}
