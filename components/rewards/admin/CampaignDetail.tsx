// components/rewards/admin/CampaignDetail.tsx
//
// One campaign for admins: what it gives, who it reaches, and the latest
// boosted bookings. CampaignDetailSkeleton has the same blocks at the same
// heights for loading.tsx.

import Link from "next/link";
import { ArrowLeft, Pencil } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { multiplierLabel } from "@/lib/rewards/campaigns";
import type { CampaignDetailData } from "@/lib/rewards/campaignAdmin";

import { CampaignActiveToggle } from "./CampaignControls";
import { CAMPAIGN_STATE_BADGE, campaignDay } from "./CampaignsList";

const Back = () => (
  <Button asChild variant="ghost" size="sm" className="-ml-2 mb-2">
    <Link href="/arena-dashboard/rewards/campaigns">
      <ArrowLeft className="h-4 w-4" />
      Campaigns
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

const STATS = ["Boosted bookings", "Accounts reached", "Extra points given"];

function rules(d: CampaignDetailData): string[] {
  const out = [d.audienceLine, `${campaignDay(d.firstDay)} to ${campaignDay(d.lastDay)}`];
  out.push(d.maxShipmentsPerOrg ? `${d.maxShipmentsPerOrg} boosted bookings per account` : "No per-account limit");
  return out;
}

export function CampaignDetailView({ d }: { d: CampaignDetailData }) {
  const badge = CAMPAIGN_STATE_BADGE[d.state];
  return (
    <div className="space-y-6">
      <div>
        <Back />
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex h-8 items-center gap-3">
              <h1 className="text-2xl font-bold tracking-tight v2:text-title v2:font-semibold v2:tracking-[-0.015em]">{d.name}</h1>
              <Badge variant={badge.variant}>{badge.label}</Badge>
            </div>
            <p className="mt-1 h-5 text-sm text-muted-foreground">
              {multiplierLabel(d.multiplier)}
              {d.updatedByName ? ` · Last changed by ${d.updatedByName}` : d.createdByName ? ` · Created by ${d.createdByName}` : ""}
            </p>
          </div>
          <div className="flex gap-2">
            <CampaignActiveToggle campaignId={d.id} isActive={d.isActive} ended={d.state === "ENDED"} />
            <Button asChild variant="outline" size="sm">
              <Link href={`/arena-dashboard/rewards/campaigns/${d.id}/edit`}>
                <Pencil className="h-4 w-4" />
                Edit
              </Link>
            </Button>
          </div>
        </div>
      </div>

      <div className="stat-strip grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Stat label={STATS[0]}>{d.bookings.toLocaleString("en-IN")}</Stat>
        <Stat label={STATS[1]}>{d.orgsReached.toLocaleString("en-IN")}</Stat>
        <Stat label={STATS[2]}>{d.bonusPoints.toLocaleString("en-IN")}</Stat>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Rules and banner</CardTitle>
          <CardDescription>{d.showBanner && d.bannerText ? `Banner: "${d.bannerText}"` : "No banner. Customers see the name and multiplier."}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {rules(d).map((r) => (
            <Badge key={r} variant="outline" className="font-normal">
              {r}
            </Badge>
          ))}
        </CardContent>
      </Card>

      <Card className="pb-0">
        <CardHeader>
          <CardTitle className="text-base">Latest boosted bookings</CardTitle>
          <CardDescription>The latest 25. Extra points are the part the campaign added.</CardDescription>
        </CardHeader>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Booking</TableHead>
              <TableHead>Account</TableHead>
              <TableHead className="text-right">Extra points</TableHead>
              <TableHead>Date</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {d.recent.length === 0 && (
              <TableRow>
                <TableCell colSpan={4} className="py-8 text-center text-sm text-muted-foreground">
                  No boosted bookings yet.
                </TableCell>
              </TableRow>
            )}
            {d.recent.map((r) => (
              <TableRow key={r.shipmentId}>
                <TableCell>
                  <Link href={`/arena-dashboard/bookings/${r.shipmentId}`} className="font-mono text-sm underline-offset-4 hover:underline">
                    {r.shipmentNumber}
                  </Link>
                </TableCell>
                <TableCell className="text-sm">{r.orgName}</TableCell>
                <TableCell className="text-right tabular-nums">{r.points.toLocaleString("en-IN")}</TableCell>
                <TableCell className="text-sm text-muted-foreground">
                  {new Date(r.createdAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" })}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}

export function CampaignDetailSkeleton() {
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
        {STATS.map((l) => (
          <Stat key={l} label={l}>
            <Skeleton className="h-5 w-16" />
          </Stat>
        ))}
      </div>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Rules and banner</CardTitle>
          <div className="flex h-5 items-center">
            <Skeleton className="h-3.5 w-72" />
          </div>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {[36, 44, 40].map((w, i) => (
            <Skeleton key={i} className="h-5 rounded-full" style={{ width: `${w * 4}px` }} />
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
