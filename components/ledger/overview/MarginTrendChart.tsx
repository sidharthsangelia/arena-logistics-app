"use client";

/**
 * Revenue and gross margin per month, last 12 months (from April 2026, when
 * the ledger's history starts). Bars side by side so each reads off the axis.
 * A month still mostly on estimated cost says so in the tooltip.
 */

import { Bar, BarChart, CartesianGrid, Tooltip, XAxis, YAxis } from "recharts";

import { ChartContainer, ChartLegend, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import type { TrendPoint } from "@/lib/ledger/overview.server";
import { rupees } from "../format";

const config = {
  revenue: { label: "Revenue (ex GST)", color: "var(--color-slate-300)" },
  margin: { label: "Gross margin", color: "var(--color-blue-600)" },
} satisfies ChartConfig;

function compact(v: number): string {
  if (v === 0) return "0";
  if (Math.abs(v) >= 10_000_000) return `${(v / 10_000_000).toFixed(1)}Cr`;
  if (Math.abs(v) >= 100_000) return `${(v / 100_000).toFixed(1)}L`;
  if (Math.abs(v) >= 1_000) return `${Math.round(v / 1_000)}k`;
  return String(Math.round(v));
}

export function MarginTrendChart({ data }: { data: TrendPoint[] }) {
  const byLabel = new Map(data.map((d) => [d.label, d]));
  if (!data.some((d) => d.revenue !== 0)) {
    return (
      <div className="flex h-64 items-center justify-center text-sm text-muted-foreground">
        No sales in these months yet.
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <ChartLegend config={config} />
      <ChartContainer config={config} className="h-64">
        <BarChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: 4 }}>
          <CartesianGrid vertical={false} />
          <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} fontSize={11} />
          <YAxis tickFormatter={compact} tickLine={false} axisLine={false} width={44} fontSize={11} />
          <Tooltip
            cursor={{ fill: "var(--color-muted)", opacity: 0.4 }}
            content={
              <ChartTooltipContent
                config={config}
                labelFormatter={(label) => {
                  const p = byLabel.get(String(label));
                  if (!p) return String(label);
                  const parts = [String(label)];
                  if (p.marginPct != null) parts.push(`${p.marginPct.toFixed(1)}% margin`);
                  if (p.estimatedSharePct > 0) parts.push(`${Math.round(p.estimatedSharePct)}% estimated`);
                  return parts.join(" · ");
                }}
                valueFormatter={(v) => rupees(v)}
              />
            }
          />
          <Bar dataKey="revenue" fill="var(--color-revenue)" radius={[2, 2, 0, 0]} maxBarSize={22} />
          <Bar dataKey="margin" fill="var(--color-margin)" radius={[2, 2, 0, 0]} maxBarSize={22} />
        </BarChart>
      </ChartContainer>
    </div>
  );
}
