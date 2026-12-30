// components/rewards/admin/CouponDetail.tsx
//
// One coupon for admins: what it gives, its rules, who has it, and every use.
// CouponDetailSkeleton has the same blocks at the same heights for
// loading.tsx, so the page does not move when the data lands.

import Link from "next/link";
import { ArrowLeft, Pencil } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { couponEffectLabel } from "@/lib/rewards/coupons";
import type { CouponDetail as Detail } from "@/lib/rewards/couponAdmin";

import { CouponActiveToggle, CouponAssignments } from "./CouponControls";
import { KIND_LABEL, STATE_BADGE, inr } from "./CouponsList";

function day(d: Date | null) {
  return d ? d.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" }) : null;
}

function rules(c: Detail["coupon"]): string[] {
  const out: string[] = [];
  out.push(c.audience === "ALL" ? "All accounts" : c.audience === "BA" ? "Business associates only" : "Standard accounts only");
  out.push(c.mode === null ? "International and domestic" : c.mode === "DOMESTIC" ? "Domestic only" : "International only");
  if (c.countries.length) out.push(`To ${c.countries.join(", ")}`);
  if (c.minGrossTotal) out.push(`Bookings of ${inr(c.minGrossTotal)} or more`);
  if (c.newOrgsOnly) out.push("No delivered shipment yet");
  if (c.firstBookingOnly) out.push("First booking only");
  if (c.validFrom || c.validTo) out.push(`${day(c.validFrom) ?? "Now"} to ${day(c.validTo) ?? "no end"}`);
  out.push(c.maxRedemptions ? `${c.maxRedemptions} uses in all` : "No total use limit");
  out.push(c.maxPerOrg ? `${c.maxPerOrg} per account` : "No per-account limit");
  return out;
}

const Back = () => (
  <Button asChild variant="ghost" size="sm" className="-ml-2 mb-2">
    <Link href="/arena-dashboard/rewards/coupons">
      <ArrowLeft className="h-4 w-4" />
      Coupons
    </Link>
  </Button>
);

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Card className="py-4">
      <CardContent className="px-4">
        <p className="text-xs text-muted-foreground">{label}</p>
        <div className="mt-1 flex h-7 items-center text-xl font-semibold tabular-nums">{children}</div>
      </CardContent>
    </Card>
  );
}

export function CouponDetailView({ d }: { d: Detail }) {
  const c = d.coupon;
  const badge = STATE_BADGE[d.state];
  return (
    <div className="space-y-6">
      <div>
        <Back />
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex h-8 items-center gap-3">
              <h1 className="text-2xl font-bold tracking-tight v2:text-title v2:font-semibold v2:tracking-[-0.015em]">{c.title}</h1>
              <Badge variant={badge.variant}>{badge.label}</Badge>
            </div>
            <p className="mt-1 h-5 text-sm text-muted-foreground">
              {couponEffectLabel({ ...c, bonusMultiplier: c.bonusMultiplier === null ? null : Number(c.bonusMultiplier) })}
              {" · "}
              {KIND_LABEL[c.kind]}
              {c.code ? (
                <>
                  {" · "}
                  <span className="font-mono">{c.code}</span>
                </>
              ) : null}
            </p>
          </div>
          <div className="flex gap-2">
            <CouponActiveToggle couponId={c.id} isActive={c.isActive} />
            <Button asChild variant="outline" size="sm">
              <Link href={`/arena-dashboard/rewards/coupons/${c.id}/edit`}>
                <Pencil className="h-4 w-4" />
                Edit
              </Link>
            </Button>
          </div>
        </div>
      </div>

      <div className="stat-strip grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Stat label="Uses (not cancelled)">
          {c.redemptionCount}
          {c.maxRedemptions !== null ? <span className="text-sm text-muted-foreground">&nbsp;/ {c.maxRedemptions}</span> : null}
        </Stat>
        <Stat label="Discount given">{inr(d.discountGiven)}</Stat>
        <Stat label="Bonus points added">{d.bonusPoints.toLocaleString("en-IN")}</Stat>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Rules</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {rules(c).map((r) => (
            <Badge key={r} variant="outline" className="font-normal">
              {r}
            </Badge>
          ))}
        </CardContent>
      </Card>

      {c.kind === "ASSIGNED" && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Accounts</CardTitle>
            <CardDescription>Only these accounts see and can use this coupon. Saving asks you to confirm it is you.</CardDescription>
          </CardHeader>
          <CardContent>
            <CouponAssignments couponId={c.id} initial={d.assignments} />
          </CardContent>
        </Card>
      )}

      <Card className="pb-0">
        <CardHeader>
          <CardTitle className="text-base">Uses</CardTitle>
          <CardDescription>The latest 50. A cancelled booking gives its use back.</CardDescription>
        </CardHeader>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Booking</TableHead>
              <TableHead>Account</TableHead>
              <TableHead>By</TableHead>
              <TableHead className="text-right">Gave</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Date</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {d.redemptions.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="py-8 text-center text-sm text-muted-foreground">
                  Not used yet.
                </TableCell>
              </TableRow>
            )}
            {d.redemptions.map((r) => (
              <TableRow key={r.id}>
                <TableCell>
                  <Link href={`/arena-dashboard/bookings/${r.shipmentId}`} className="font-mono text-sm underline-offset-4 hover:underline">
                    {r.shipmentNumber}
                  </Link>
                </TableCell>
                <TableCell className="text-sm">{r.orgName}</TableCell>
                <TableCell className="text-sm text-muted-foreground">{r.byName ?? ""}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {r.discount > 0 ? inr(r.discount) : `${r.bonusPoints.toLocaleString("en-IN")} pts`}
                </TableCell>
                <TableCell>
                  <Badge variant={r.status === "APPLIED" ? "secondary" : "outline"}>
                    {r.status === "APPLIED" ? "Used" : "Given back"}
                  </Badge>
                </TableCell>
                <TableCell className="text-sm text-muted-foreground">{day(new Date(r.createdAt))}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}

export function CouponDetailSkeleton() {
  return (
    <div className="space-y-6">
      <div>
        <Back />
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex h-8 items-center gap-3">
              <Skeleton className="h-6 w-56" />
              <Skeleton className="h-5 w-14 rounded-full" />
            </div>
            <div className="mt-1 flex h-5 items-center">
              <Skeleton className="h-3.5 w-64" />
            </div>
          </div>
          <div className="flex gap-2">
            <Skeleton className="h-8 w-20" />
            <Skeleton className="h-8 w-16" />
          </div>
        </div>
      </div>
      <div className="stat-strip grid grid-cols-1 gap-4 sm:grid-cols-3">
        {["Uses (not cancelled)", "Discount given", "Bonus points added"].map((l) => (
          <Stat key={l} label={l}>
            <Skeleton className="h-5 w-16" />
          </Stat>
        ))}
      </div>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Rules</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {[24, 32, 28, 24].map((w, i) => (
            <Skeleton key={i} className="h-5 rounded-full" style={{ width: `${w * 4}px` }} />
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
