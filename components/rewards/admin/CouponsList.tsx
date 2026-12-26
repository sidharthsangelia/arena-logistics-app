// components/rewards/admin/CouponsList.tsx
//
// The admin coupon list: header, table, and a skeleton of the same shape. The
// header is fixed copy shared with loading.tsx, so nothing moves when the
// table lands.

import Link from "next/link";
import { Plus } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { couponEffectLabel } from "@/lib/rewards/coupons";
import type { CouponListRow, CouponState } from "@/lib/rewards/couponAdmin";

export const KIND_LABEL = { PUBLIC: "Public code", ASSIGNED: "Chosen accounts", AUTO: "Auto-applied" } as const;

export const STATE_BADGE: Record<CouponState, { label: string; variant: "default" | "secondary" | "outline" | "destructive" }> = {
  ACTIVE: { label: "Active", variant: "default" },
  SCHEDULED: { label: "Scheduled", variant: "secondary" },
  PAUSED: { label: "Paused", variant: "outline" },
  ENDED: { label: "Ended", variant: "outline" },
  USED_UP: { label: "Used up", variant: "outline" },
};

export function inr(n: number) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(n);
}

export function CouponsHeader({ couponsLive }: { couponsLive: boolean | null }) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight v2:text-title v2:font-semibold v2:tracking-[-0.015em]">Coupons</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Percent off and bonus points offers: public codes, offers for chosen accounts, and offers applied for you.
        </p>
        <div className="mt-2 flex h-5 items-center">
          {couponsLive === false && (
            <p className="text-xs text-amber-700 dark:text-amber-400">
              Coupons are switched off in this deployment (REWARDS_COUPONS_ENABLED). You can set them up; customers will
              not see them yet.
            </p>
          )}
        </div>
      </div>
      <Button asChild>
        <Link href="/arena-dashboard/rewards/coupons/new">
          <Plus className="h-4 w-4" />
          New coupon
        </Link>
      </Button>
    </div>
  );
}

const HEADS = ["Coupon", "Gives", "How", "Status", "Uses", "Given away", ""];

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <Card className="py-0">
      <Table>
        <TableHeader>
          <TableRow>
            {HEADS.map((h, i) => (
              <TableHead key={i} className={i >= 4 && i <= 5 ? "text-right" : undefined}>
                {h}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>{children}</TableBody>
      </Table>
    </Card>
  );
}

export function CouponsTable({ rows }: { rows: CouponListRow[] }) {
  return (
    <Shell>
      {rows.length === 0 && (
        <TableRow>
          <TableCell colSpan={HEADS.length} className="py-10 text-center text-sm text-muted-foreground">
            No coupons yet.
          </TableCell>
        </TableRow>
      )}
      {rows.map((r) => {
        const badge = STATE_BADGE[r.state];
        return (
          <TableRow key={r.id}>
            <TableCell>
              <Link href={`/arena-dashboard/rewards/coupons/${r.id}`} className="font-medium underline-offset-4 hover:underline">
                {r.title}
              </Link>
              <p className="h-4 font-mono text-xs text-muted-foreground">{r.code ?? ""}</p>
            </TableCell>
            <TableCell className="text-sm">{couponEffectLabel(r)}</TableCell>
            <TableCell className="text-sm text-muted-foreground">
              {KIND_LABEL[r.kind]}
              {r.kind === "ASSIGNED" ? ` (${r.assignedCount})` : ""}
            </TableCell>
            <TableCell>
              <Badge variant={badge.variant}>{badge.label}</Badge>
            </TableCell>
            <TableCell className="text-right tabular-nums">
              {r.uses}
              {r.maxRedemptions !== null ? ` / ${r.maxRedemptions}` : ""}
            </TableCell>
            <TableCell className="text-right tabular-nums">
              {r.type === "PERCENT_OFF" ? inr(r.discountGiven) : `${r.bonusPoints.toLocaleString("en-IN")} pts`}
            </TableCell>
            <TableCell className="text-right">
              <Button asChild variant="ghost" size="sm">
                <Link href={`/arena-dashboard/rewards/coupons/${r.id}`}>Open</Link>
              </Button>
            </TableCell>
          </TableRow>
        );
      })}
    </Shell>
  );
}

export function CouponsTableSkeleton() {
  return (
    <Shell>
      {Array.from({ length: 5 }).map((_, i) => (
        <TableRow key={i}>
          <TableCell>
            <div className="flex h-5 items-center">
              <Skeleton className="h-3.5 w-36" />
            </div>
            <div className="flex h-4 items-center">
              <Skeleton className="h-3 w-20" />
            </div>
          </TableCell>
          <TableCell>
            <Skeleton className="h-3.5 w-28" />
          </TableCell>
          <TableCell>
            <Skeleton className="h-3.5 w-24" />
          </TableCell>
          <TableCell>
            <Skeleton className="h-5 w-16 rounded-full" />
          </TableCell>
          <TableCell>
            <Skeleton className="ml-auto h-3.5 w-10" />
          </TableCell>
          <TableCell>
            <Skeleton className="ml-auto h-3.5 w-14" />
          </TableCell>
          <TableCell>
            <div className="flex h-8 items-center justify-end">
              <Skeleton className="h-3.5 w-10" />
            </div>
          </TableCell>
        </TableRow>
      ))}
    </Shell>
  );
}
