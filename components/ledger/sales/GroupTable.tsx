"use client";

/**
 * Margin grouped by one slice. Every row says how much of it is still on
 * estimated cost, so a group that looks profitable on estimates is visibly
 * unconfirmed (docs/adminLedger.md section 5, Roll-ups).
 */

import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { MARGIN_SLICE_LABELS, type MarginSlice } from "@/lib/ledger/config";
import type { MarginGroup } from "@/lib/ledger/pnl";

import { pct, rupeesExact } from "../format";

const HEAD = ["Sales", "Revenue", "Cost", "Margin", "%", "Estimated"];

export function GroupTable({ slice, groups }: { slice: MarginSlice; groups: MarginGroup[] | null }) {
  return (
    <div className="overflow-x-auto rounded-md border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{MARGIN_SLICE_LABELS[slice]}</TableHead>
            {HEAD.map((h) => (
              <TableHead key={h} className="text-right">
                {h}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {groups == null ? (
            Array.from({ length: 8 }).map((_, i) => (
              <TableRow key={i} className="h-12">
                <TableCell><Skeleton className="h-3.5 w-40" /></TableCell>
                {HEAD.map((h) => (
                  <TableCell key={h}><Skeleton className="ml-auto h-3.5 w-14" /></TableCell>
                ))}
              </TableRow>
            ))
          ) : groups.length === 0 ? (
            <TableRow>
              <TableCell colSpan={7} className="h-24 text-center text-sm text-muted-foreground">
                No sales match these filters.
              </TableCell>
            </TableRow>
          ) : (
            groups.map((g) => (
              <TableRow key={g.key} className="h-12">
                <TableCell className="max-w-[260px]">
                  <span className="block truncate text-sm">{g.label}</span>
                  {g.lossCount > 0 ? (
                    <span className="text-xs text-red-700 dark:text-red-400">{g.lossCount} loss-making</span>
                  ) : null}
                </TableCell>
                <TableCell className="text-right tabular-nums">{g.count}</TableCell>
                <TableCell className="text-right tabular-nums">{rupeesExact(g.revenue)}</TableCell>
                <TableCell className="text-right tabular-nums text-muted-foreground">{rupeesExact(g.cost)}</TableCell>
                <TableCell className={g.margin < 0 ? "text-right font-medium tabular-nums text-red-700" : "text-right font-medium tabular-nums"}>
                  {rupeesExact(g.margin)}
                </TableCell>
                <TableCell className="text-right tabular-nums">{pct(g.marginPct)}</TableCell>
                <TableCell className="text-right">
                  <Badge variant="outline" className="font-normal tabular-nums">
                    {Math.round(g.estimatedSharePct)}%
                  </Badge>
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </div>
  );
}
