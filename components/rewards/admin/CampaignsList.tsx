// components/rewards/admin/CampaignsList.tsx
//
// The admin campaign list: header, table, and a skeleton of the same shape.
// The header is fixed copy shared with loading.tsx, so nothing moves when the
// table lands.

import Link from "next/link";
import { Plus } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { multiplierLabel, type CampaignState } from "@/lib/rewards/campaigns";
import type { CampaignListRow } from "@/lib/rewards/campaignAdmin";

export const CAMPAIGN_STATE_BADGE: Record<CampaignState, { label: string; variant: "default" | "secondary" | "outline" }> = {
  LIVE: { label: "Live", variant: "default" },
  SCHEDULED: { label: "Scheduled", variant: "secondary" },
  PAUSED: { label: "Paused", variant: "outline" },
  ENDED: { label: "Ended", variant: "outline" },
};

export function campaignDay(day: string) {
  return new Date(`${day}T12:00:00+05:30`).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });
}

export function CampaignsHeader() {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight v2:text-title v2:font-semibold v2:tracking-[-0.015em]">Campaigns</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Time-boxed points multipliers, with an optional banner. When two run at once, the higher multiplier wins.
        </p>
      </div>
      <Button asChild>
        <Link href="/arena-dashboard/rewards/campaigns/new">
          <Plus className="h-4 w-4" />
          New campaign
        </Link>
      </Button>
    </div>
  );
}

const HEADS = ["Campaign", "Boost", "Who", "Runs", "Status", "Bookings", "Extra points", ""];
const RIGHT = new Set([5, 6]);

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <Card className="py-0">
      <Table>
        <TableHeader>
          <TableRow>
            {HEADS.map((h, i) => (
              <TableHead key={i} className={RIGHT.has(i) ? "text-right" : undefined}>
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

export function CampaignsTable({ rows }: { rows: CampaignListRow[] }) {
  return (
    <Shell>
      {rows.length === 0 && (
        <TableRow>
          <TableCell colSpan={HEADS.length} className="py-10 text-center text-sm text-muted-foreground">
            No campaigns yet.
          </TableCell>
        </TableRow>
      )}
      {rows.map((r) => {
        const badge = CAMPAIGN_STATE_BADGE[r.state];
        return (
          <TableRow key={r.id}>
            <TableCell>
              <Link href={`/arena-dashboard/rewards/campaigns/${r.id}`} className="font-medium underline-offset-4 hover:underline">
                {r.name}
              </Link>
            </TableCell>
            <TableCell className="text-sm">{multiplierLabel(r.multiplier)}</TableCell>
            <TableCell className="text-sm text-muted-foreground">{r.audienceLine}</TableCell>
            <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
              {campaignDay(r.firstDay)} to {campaignDay(r.lastDay)}
            </TableCell>
            <TableCell>
              <Badge variant={badge.variant}>{badge.label}</Badge>
            </TableCell>
            <TableCell className="text-right tabular-nums">{r.bookings.toLocaleString("en-IN")}</TableCell>
            <TableCell className="text-right tabular-nums">{r.bonusPoints.toLocaleString("en-IN")} pts</TableCell>
            <TableCell className="text-right">
              <Button asChild variant="ghost" size="sm">
                <Link href={`/arena-dashboard/rewards/campaigns/${r.id}`}>Open</Link>
              </Button>
            </TableCell>
          </TableRow>
        );
      })}
    </Shell>
  );
}

const WIDTHS = ["w-36", "w-16", "w-28", "w-40", "", "w-10", "w-14", ""];

export function CampaignsTableSkeleton() {
  return (
    <Shell>
      {Array.from({ length: 5 }).map((_, i) => (
        <TableRow key={i}>
          {WIDTHS.map((w, col) => (
            <TableCell key={col}>
              {col === 4 ? (
                <Skeleton className="h-5 w-16 rounded-full" />
              ) : col === 7 ? (
                <div className="flex h-8 items-center justify-end">
                  <Skeleton className="h-3.5 w-10" />
                </div>
              ) : (
                <Skeleton className={`h-3.5 ${w} ${RIGHT.has(col) ? "ml-auto" : ""}`} />
              )}
            </TableCell>
          ))}
        </TableRow>
      ))}
    </Shell>
  );
}
