"use client";

/**
 * The P&L card for one sale (docs/adminLedger.md section 5): margin and state
 * on top, then what the customer paid against what it cost us, then links to
 * the records behind it. Built from the row the table already holds, so it
 * opens instantly with no second request.
 */

import Link from "next/link";
import { ArrowUpRight } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  BUSINESS_LINE_LABELS,
  CUSTOMER_KIND_LABELS,
  PNL_STATE_HINTS,
} from "@/lib/ledger/config";
import type { PnlRow } from "@/lib/ledger/pnl";

import { istDate, pct, rupeesExact } from "../format";
import { PnlStateBadge } from "./PnlStateBadge";

function Line({ label, value, hint, strong }: { label: string; value: string; hint?: string; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5 text-sm">
      <div className="min-w-0">
        <p className={strong ? "font-medium" : undefined}>{label}</p>
        {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      </div>
      <span className={strong ? "shrink-0 font-semibold tabular-nums" : "shrink-0 tabular-nums"}>{value}</span>
    </div>
  );
}

const COST_SOURCE: Record<PnlRow["costSource"], string> = {
  BOOKING: "Estimated: vendor price at booking",
  FORMULA: "Estimated: worked back from our markup",
  IMPORT: "From the vendor's sheet",
  BILL: "From the vendor's bill",
  NONE: "No cost recorded",
};

export function PnlSheet({ row, onOpenChange }: { row: PnlRow | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={row != null} onOpenChange={onOpenChange}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-md">
        {row ? (
          <>
            <SheetHeader>
              <SheetTitle className="flex flex-wrap items-center gap-2">
                {row.reference}
                <PnlStateBadge state={row.state} isLoss={row.isLoss} />
              </SheetTitle>
              <SheetDescription>
                {row.customerName} · {CUSTOMER_KIND_LABELS[row.customerKind]} · {istDate(row.date)}
              </SheetDescription>
            </SheetHeader>

            <div className="space-y-5 px-4 pb-6">
              <div className="rounded-lg border p-4">
                <p className="text-xs text-muted-foreground">Gross margin</p>
                <p
                  className={
                    row.isLoss
                      ? "text-2xl font-semibold tabular-nums text-red-700 dark:text-red-400"
                      : "text-2xl font-semibold tabular-nums"
                  }
                >
                  {row.margin == null ? "Not known" : rupeesExact(row.margin)}
                </p>
                <p className="text-xs text-muted-foreground">
                  {pct(row.marginPct)} of revenue. {PNL_STATE_HINTS[row.state]}
                </p>
              </div>

              <div>
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  What the customer paid
                </p>
                <Line
                  label={BUSINESS_LINE_LABELS[row.businessLine]}
                  value={rupeesExact(row.revenueMain)}
                  hint={row.kind === "SHIPMENT" ? `${row.destinationName}` : undefined}
                />
                {row.revenueFirstMile ? <Line label="First mile pickup" value={rupeesExact(row.revenueFirstMile)} /> : null}
                <Line label="Revenue, without GST" value={rupeesExact(row.revenue)} strong />
                {row.discount ? <Line label="Coupon and points taken off" value={`-${rupeesExact(row.discount)}`} hint="Already netted out of revenue" /> : null}
                <Line label="GST charged" value={rupeesExact(row.gst)} hint="Not part of margin" />
                <Line label="Paid in total" value={rupeesExact(row.gross)} />
              </div>

              <Separator />

              <div>
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  What it cost us
                </p>
                <Line
                  label={`Main vendor: ${row.vendorName}`}
                  value={row.costMain == null ? "Not known" : rupeesExact(row.costMain)}
                  hint={COST_SOURCE[row.costSource]}
                />
                {row.costFirstMile != null ? (
                  <Line
                    label={`First mile: ${row.legs[1]?.vendorName ?? "vendor"}`}
                    value={rupeesExact(row.costFirstMile)}
                    hint={COST_SOURCE[row.costSource]}
                  />
                ) : null}
                {row.state === "DISPUTE" ? (
                  <p className="py-1 text-xs text-amber-800 dark:text-amber-300">
                    A bill line for this shipment is over the variance limit and waits in the Inbox.
                  </p>
                ) : null}
                <Line label="Payment gateway fee" value="Not tracked yet" hint="Arrives with bank and Razorpay matching" />
                <Line label="Cost, without GST" value={row.cost == null ? "Not known" : rupeesExact(row.cost)} strong />
              </div>

              <Separator />

              <div className="flex flex-wrap gap-2">
                {row.kind === "SHIPMENT" ? (
                  <Button asChild size="sm" variant="outline">
                    <Link href={`/arena-dashboard/${row.businessLine === "DOMESTIC" ? "domestic-bookings" : "bookings"}/${row.id}`}>
                      Booking <ArrowUpRight className="ml-1 h-3.5 w-3.5" />
                    </Link>
                  </Button>
                ) : (
                  <Button asChild size="sm" variant="outline">
                    <Link href={`/arena-dashboard/invoices/manual/${row.id}`}>
                      Invoice <ArrowUpRight className="ml-1 h-3.5 w-3.5" />
                    </Link>
                  </Button>
                )}
                {row.awb ? <Badge variant="outline" className="font-mono">AWB {row.awb}</Badge> : null}
              </div>
            </div>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
