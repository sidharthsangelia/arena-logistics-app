// components/rewards/admin/LiabilityReport.tsx
//
// The rewards overview for admins (rewardsSystem.md 17): outstanding points as
// a liability, what is coming, cost against markup, by month, and how many
// accounts sit in each tier. The header and every label are fixed and shared
// with the skeleton; only the numbers wait.

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { LiabilityReport as Report } from "@/lib/rewards/report";

function inr(n: number) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(n);
}
function share(n: number | null) {
  return n === null ? "No bookings" : `${(n * 100).toFixed(1)}%`;
}
function monthLabel(m: string) {
  return new Intl.DateTimeFormat("en-IN", { month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date(`${m}-15T12:00:00+05:30`));
}

export function OverviewHeader() {
  return (
    <div className="mb-6">
      <h1 className="text-2xl font-bold tracking-tight v2:text-title v2:font-semibold v2:tracking-[-0.015em]">Rewards overview</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Points outstanding are money Arena owes customers as future discounts. 1 point is ₹1.
      </p>
    </div>
  );
}

const TILES = [
  { key: "available", label: "Outstanding, usable now", hint: "The liability" },
  { key: "pending", label: "Pending", hint: "Unlock on delivery or payment" },
  { key: "expiring30", label: "Expiring in 30 days", hint: "Unless used" },
  { key: "expiring90", label: "Expiring in 90 days", hint: "Unless used" },
] as const;

const MONTH_HEADS = ["Month", "Points issued", "Points used", "Points expired", "Coupon discounts"];

export function LiabilityTiles({ report }: { report: Report | null }) {
  return (
    <div className="stat-strip grid grid-cols-2 gap-4 lg:grid-cols-4">
      {TILES.map((t) => (
        <Card key={t.key}>
          <CardContent className="space-y-1 py-5 v2:py-0">
            <p className="text-xs text-muted-foreground">{t.label}</p>
            <div className="flex h-8 items-center">
              {report ? <p className="text-2xl font-semibold">{inr(report[t.key])}</p> : <Skeleton className="h-6 w-24" />}
            </div>
            <p className="text-xs text-muted-foreground">{t.hint}</p>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

export function CostCard({ report }: { report: Report | null }) {
  const rows = [
    { label: "Coupon and points discounts, as a share of markup earned", value: report ? share(report.discountShareOfMarkup) : null },
    { label: "Points issued, as a share of markup earned", value: report ? share(report.issuedShareOfMarkup) : null },
    { label: "Markup earned on bookings", value: report ? inr(report.totals.markupEarned) : null },
    { label: "Accounts with points", value: report ? report.accounts.toLocaleString("en-IN") : null },
  ];
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Cost, last 12 months</CardTitle>
        <CardDescription>Against the markup Arena earned on the same bookings.</CardDescription>
      </CardHeader>
      <CardContent className="divide-y text-sm">
        {rows.map((r) => (
          <div key={r.label} className="flex items-center justify-between gap-4 py-2">
            <span className="text-muted-foreground">{r.label}</span>
            <span className="flex h-5 items-center font-medium">{r.value ?? <Skeleton className="h-3.5 w-16" />}</span>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

export function TierCard({ report, tiersOn, tierCount }: { report: Report | null; tiersOn: boolean; tierCount: number }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Accounts by tier</CardTitle>
        <CardDescription>
          {tiersOn ? "After the latest monthly run, pins aside." : "Tiers are switched off (REWARDS_TIERS_ENABLED). Everyone earns the interim rate."}
        </CardDescription>
      </CardHeader>
      <CardContent className="divide-y text-sm">
        {(report?.tiers ?? Array.from({ length: tierCount }, (_, i) => ({ key: String(i), name: "", orgs: 0 }))).map((t) => (
          <div key={t.key} className="flex items-center justify-between py-2">
            <span className="flex h-5 items-center">{report ? t.name : <Skeleton className="h-3.5 w-20" />}</span>
            <span className="flex h-5 items-center font-medium">{report ? t.orgs.toLocaleString("en-IN") : <Skeleton className="h-3.5 w-8" />}</span>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

export function MonthsCard({ report }: { report: Report | null }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">By month</CardTitle>
        <CardDescription>Issued counts points as they unlock. Used leaves out points returned on cancellations.</CardDescription>
      </CardHeader>
      <CardContent className="p-0">
        <Table>
          <TableHeader>
            <TableRow>
              {MONTH_HEADS.map((h, i) => (
                <TableHead key={h} className={i === 0 ? "pl-6" : "text-right"}>
                  {h}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {report
              ? [...report.months].reverse().map((m) => (
                  <TableRow key={m.month}>
                    <TableCell className="pl-6">{monthLabel(m.month)}</TableCell>
                    <TableCell className="text-right">{inr(m.issued)}</TableCell>
                    <TableCell className="text-right">{inr(m.redeemed)}</TableCell>
                    <TableCell className="text-right">{inr(m.expired)}</TableCell>
                    <TableCell className="text-right">{inr(m.couponDiscount)}</TableCell>
                  </TableRow>
                ))
              : Array.from({ length: 12 }).map((_, i) => (
                  <TableRow key={i}>
                    {MONTH_HEADS.map((h, j) => (
                      <TableCell key={h} className={j === 0 ? "pl-6" : ""}>
                        <div className={j === 0 ? "flex h-5 items-center" : "flex h-5 items-center justify-end"}>
                          <Skeleton className={j === 0 ? "h-3.5 w-20" : "h-3.5 w-14"} />
                        </div>
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

export function LiabilityReportView({ report, tiersOn, tierCount }: { report: Report | null; tiersOn: boolean; tierCount: number }) {
  return (
    <div className="space-y-6">
      <LiabilityTiles report={report} />
      <div className="grid gap-6 lg:grid-cols-2">
        <CostCard report={report} />
        <TierCard report={report} tiersOn={tiersOn} tierCount={tierCount} />
      </div>
      <MonthsCard report={report} />
      <p className="flex h-4 items-center text-xs text-muted-foreground">
        {report ? `Numbers in force: ${report.configVersion}.` : <Skeleton className="h-3 w-40" />}
      </p>
    </div>
  );
}
