"use client";

import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { ArrowRight } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusPill } from "@/components/ui/status-pill";

import { formatDate, formatMoney, formatTime, formatWeight } from "@/utils/format";
import {
  SHIPMENT_JOURNEY_STEP,
  SHIPMENT_JOURNEY_STEPS,
  STATUS_CONFIG,
} from "@/utils/statusConfigColors";
import type { ShipmentRow } from "@/queries/shipments";
import { DataTableColumnHeader } from "@/components/data-table/DataTableColumnHeader";
import { useIsArenaOrg } from "@/hooks/useIsArenaOrg";
import { brandServiceName } from "@/lib/branding/serviceName";
import { CopyIcon } from "@/components/booking/CopyButton";

// Columns a user is allowed to hide via the "View" menu. Keep the identity
// (shipmentNumber), status, and the row action pinned/always-visible.
export const SHIPMENT_TOGGLEABLE_COLUMNS: { id: string; label: string }[] = [
  { id: "org", label: "BA / Client" },
  { id: "route", label: "Route" },
  { id: "carrier", label: "Carrier" },
  { id: "packages", label: "Pieces" },
  { id: "totalActualWeightKg", label: "Weight" },
  { id: "quotedTotal", label: "Freight" },
  { id: "bookedAt", label: "Booked" },
];

/**
 * The carrier column, split by who is reading it (carrierBranding.md D11).
 *
 * Arena staff get the sourcing vendor above the raw product name — that pair is
 * the record they book and reconcile against. Customers get the white-labelled
 * service alone: the vendor line is dropped entirely, because "ShipGlobal" as a
 * bare word is the disclosure this whole layer exists to prevent, and there is
 * nothing to white-label it INTO (the vendor is not a carrier the customer
 * bought).
 *
 * A component rather than an inline cell so the check is `useIsArenaOrg()` — the
 * same Clerk orgId rule every other branded surface uses. The table's `client`
 * prop would have been closer to hand but it defaults to false, which fails OPEN
 * on any caller that forgets to pass it.
 */
function CarrierCell({
  vendorName,
  productName,
}: {
  vendorName: string | null;
  productName: string | null;
}) {
  const isArena = useIsArenaOrg();

  if (!isArena) {
    const service = brandServiceName(productName);
    return (
      <p className="max-w-[130px] truncate text-xs text-foreground">
        {service || "—"}
      </p>
    );
  }

  return (
    <div>
      <p className="text-xs text-foreground">{vendorName ?? "—"}</p>
      {productName && (
        <p className="mt-0.5 max-w-[130px] truncate text-[10px] text-muted-foreground v2:text-meta">
          {productName}
        </p>
      )}
    </div>
  );
}

// ── First-load placeholders ─────────────────────────────────────────────────
// Each column's placeholder is sized to its real cell: a bar inside a box of the
// real line's height (16px for text-xs, 14px for the 10px sub line, 16px for
// the new look's 12px one), so rows
// are as tall as loaded ones and the columns settle at their loaded widths.

function LineSkeleton({ width, small = false }: { width: string; small?: boolean }) {
  return (
    <div className={small ? "mt-0.5 flex h-3.5 items-center v2:h-4" : "flex h-4 items-center"}>
      <Skeleton className={`${small ? "h-2.5" : "h-3"} ${width}`} />
    </div>
  );
}

function TwoLineSkeleton({ first, second }: { first: string; second: string }) {
  return (
    <div>
      <LineSkeleton width={first} />
      <LineSkeleton width={second} small />
    </div>
  );
}

export function getShipmentColumns(client = false): ColumnDef<ShipmentRow>[] {
  return [
    {
      accessorKey: "shipmentNumber",
      id: "shipmentNumber",
      enableHiding: false,
      meta: { skeleton: <TwoLineSkeleton first="w-28" second="w-16" /> },
      header: ({ column }) => <DataTableColumnHeader column={column} title="Shipment" />,
      cell: ({ row }) => (
        <div className="group/ref flex items-start gap-0.5">
        <Link
          href={
            client
              ? `/shipments/${row.original.id}`
              : row.original.mode === "DOMESTIC"
                ? `/arena-dashboard/domestic-bookings/${row.original.id}`
                : `/arena-dashboard/bookings/${row.original.id}`
          }
          className="block"
        >
          <p className="flex items-center gap-1.5 font-mono text-xs font-semibold text-foreground hover:underline">
            {row.original.shipmentNumber}
            {/* Domestic is the exception, so only it is marked. Badging both
                would double the ink on every row to say what is usually
                obvious from the route column beside it. */}
            {row.original.mode === "DOMESTIC" && (
              <span className="rounded bg-muted px-1 py-px text-[9px] font-medium uppercase tracking-wide text-muted-foreground v2:py-0 v2:text-meta v2:leading-4 v2:normal-case v2:tracking-normal">
                Dom
              </span>
            )}
          </p>
          <p className="mt-0.5 text-[10px] text-muted-foreground v2:text-meta">
            {formatDate(row.original.createdAt)}
          </p>
        </Link>
        <CopyIcon
          value={row.original.shipmentNumber}
          label="Shipment number"
          className="-my-1 opacity-0 group-hover/ref:opacity-100 focus-visible:opacity-100"
        />
        </div>
      ),
    },
    {
      id: "org",
      header: "BA / Client",
      meta: { skeleton: <TwoLineSkeleton first="w-24" second="w-20" /> },
      enableSorting: false,
      cell: ({ row }) => (
        <div>
          <p className="text-xs font-medium text-foreground">{row.original.org.name}</p>
          {row.original.client && (
            <p className="mt-0.5 text-[10px] text-muted-foreground v2:text-meta">
              for {row.original.client.companyName}
            </p>
          )}
        </div>
      ),
    },
    {
      id: "route",
      header: "Route",
      meta: { skeleton: <LineSkeleton width="w-40" /> },
      enableSorting: false,
      cell: ({ row }) => {
        const origin = [row.original.pickupAddress.city, row.original.pickupAddress.country]
          .filter(Boolean)
          .join(", ");
        const dest = [row.original.deliveryAddress.city, row.original.deliveryAddress.country]
          .filter(Boolean)
          .join(", ");
        return (
          <div className="flex items-center gap-1.5 text-xs">
            <span className="font-medium text-foreground">{origin || "—"}</span>
            <ArrowRight className="h-3 w-3 shrink-0 text-muted-foreground" />
            <span className="text-muted-foreground">{dest || "—"}</span>
          </div>
        );
      },
    },
    {
      id: "carrier",
      header: "Carrier",
      meta: { skeleton: <LineSkeleton width="w-24" /> },
      enableSorting: false,
      cell: ({ row }) => (
        <CarrierCell
          vendorName={row.original.selectedVendorName}
          productName={row.original.selectedProductName}
        />
      ),
    },
    {
      id: "packages",
      header: () => <div className="text-center">Pcs</div>,
      meta: { skeleton: <div className="flex h-4 items-center justify-center"><Skeleton className="h-3 w-4" /></div> },
      enableSorting: false,
      cell: ({ row }) => (
        <div className="text-center text-xs tabular-nums text-foreground">
          {row.original._count.packages}
        </div>
      ),
    },
    {
      accessorKey: "totalActualWeightKg",
      id: "totalActualWeightKg",
      meta: { skeleton: <LineSkeleton width="w-12" /> },
      header: ({ column }) => <DataTableColumnHeader column={column} title="Weight" />,
      cell: ({ row }) => (
        <span className="text-xs tabular-nums text-foreground">
          {formatWeight(row.original.totalActualWeightKg)}
        </span>
      ),
    },
    {
      accessorKey: "quotedTotal",
      id: "quotedTotal",
      meta: { skeleton: <LineSkeleton width="w-16" /> },
      header: ({ column }) => <DataTableColumnHeader column={column} title="Freight" />,
      cell: ({ row }) => (
        <span className="text-xs tabular-nums text-foreground">
          {row.original.quotedTotal
            ? formatMoney(row.original.quotedTotal, row.original.currency)
            : "—"}
        </span>
      ),
    },
    {
      accessorKey: "status",
      id: "status",
      enableHiding: false,
      meta: {
        skeleton: (
          <>
            <Skeleton className="h-5 w-20 rounded-4xl v2:hidden" />
            {/* New look: the StatusPill's label line and journey bar. */}
            <div className="hidden flex-col gap-1 v2:flex">
              <div className="flex h-5 items-center">
                <Skeleton className="h-3.5 w-20" />
              </div>
              <Skeleton className="h-1 w-20" />
            </div>
          </>
        ),
      },
      header: ({ column }) => <DataTableColumnHeader column={column} title="Status" />,
      cell: ({ row }) => {
        const cfg = STATUS_CONFIG[row.original.status] ?? {
          label: row.original.status,
          tone: "neutral" as const,
          className: "bg-secondary text-secondary-foreground border-border",
        };
        // Both looks are rendered and CSS shows one: the badge for the current
        // look, the dot, label and journey bar (decision D11) for the new one.
        return (
          <>
            <Badge variant="outline" className={`text-[11px] v2:text-xs font-medium v2:hidden ${cfg.className}`}>
              {cfg.label}
            </Badge>
            <StatusPill
              className="hidden v2:inline-flex"
              tone={cfg.tone}
              label={cfg.label}
              step={SHIPMENT_JOURNEY_STEP[row.original.status]}
              steps={SHIPMENT_JOURNEY_STEPS}
            />
          </>
        );
      },
    },
    {
      accessorKey: "bookedAt",
      id: "bookedAt",
      meta: { skeleton: <TwoLineSkeleton first="w-20" second="w-12" /> },
      header: ({ column }) => <DataTableColumnHeader column={column} title="Booked At" />,
      cell: ({ row }) => {
        const bookedAt = row.original.bookedAt;
        return (
          <div className="whitespace-nowrap text-xs text-muted-foreground">
            {bookedAt ? (
              <>
                <p>{formatDate(bookedAt)}</p>
                <p className="text-[10px] v2:text-meta">{formatTime(bookedAt)}</p>
              </>
            ) : (
              "—"
            )}
          </div>
        );
      },
    },
  ];
}

/** Customers only ever see their own org, so "org" is not something they search by. */
export function shipmentSearchPlaceholder(client: boolean) {
  return client
    ? "Search shipment #, client, city…"
    : "Search shipment #, org, client, city…";
}
