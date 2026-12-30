"use client";

/**
 * Excel export for any date range (docs/adminLedger.md section 9, Reports).
 * One workbook: summary, every sale's P&L, the four margin slices, the sales
 * register with the GST split, GST by month and customer balances. Tally XML
 * comes later, once the CA gives ledger names.
 */

import * as React from "react";
import { Download, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { rangePresets, salesParamsToSearch } from "@/lib/ledger/sales";

const SHEETS: [string, string][] = [
  ["Summary", "Revenue, vendor cost, gross margin, GST charged and what is owed, for the range."],
  ["Sales P&L", "Every shipment and manual invoice with revenue, cost, margin and state."],
  ["By customer, vendor, destination, business line", "The four margin slices, each with the share still on estimated cost."],
  ["Sales register", "Every invoice and credit note issued in the range, with CGST, SGST and IGST."],
  ["GST by month", "GST charged per month, for checking against the returns."],
  ["Vendor bills", "Every vendor bill dated in the range, with its state and how it was paid."],
  ["GST paid", "GST on posted vendor bills per month, beside the GST we charged."],
  ["Bank lines", "Every bank statement line in the range and what it was matched to."],
  ["Gateway fees", "Razorpay fees and the GST on them, by month."],
  ["Customer balances", "Owed to us with aging, wallets held, billed and received this year. As of today."],
];

export function ReportsPanel({ skeleton = false }: { skeleton?: boolean }) {
  const presets = React.useMemo(() => rangePresets(), []);
  const [from, setFrom] = React.useState(presets[0].from);
  const [to, setTo] = React.useState(presets[0].to);
  const [busy, setBusy] = React.useState(false);
  const presetKey = presets.find((p) => p.from === from && p.to === to)?.key ?? "custom";

  async function download() {
    setBusy(true);
    try {
      const res = await fetch(`/api/ledger/export?${salesParamsToSearch({ from, to })}`, { cache: "no-store" });
      if (res.status === 401) {
        window.location.reload();
        return;
      }
      if (!res.ok) throw new Error("Could not build the workbook.");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `arena-ledger_${from}_to_${to}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Download the ledger as Excel</CardTitle>
          <CardDescription>Dates are in IST and include both ends.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label>Range</Label>
            <Select
              value={presetKey}
              disabled={skeleton}
              onValueChange={(v) => {
                const p = presets.find((x) => x.key === v);
                if (p) {
                  setFrom(p.from);
                  setTo(p.to);
                }
              }}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {presets.map((p) => (
                  <SelectItem key={p.key} value={p.key}>
                    {p.label}
                  </SelectItem>
                ))}
                <SelectItem value="custom" disabled>
                  Custom dates
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label htmlFor="export-from">From</Label>
              <Input id="export-from" type="date" value={from} max={to} disabled={skeleton} onChange={(e) => e.target.value && setFrom(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="export-to">To</Label>
              <Input id="export-to" type="date" value={to} min={from} disabled={skeleton} onChange={(e) => e.target.value && setTo(e.target.value)} />
            </div>
          </div>
          <Button onClick={download} disabled={busy || skeleton} className="w-full">
            {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}
            Download Excel
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">What is in the workbook</CardTitle>
          <CardDescription>Amounts are numbers with two decimals, so the sheets add up.</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="space-y-3">
            {SHEETS.map(([name, what]) => (
              <li key={name}>
                <p className="text-sm font-medium">{name}</p>
                <p className="text-sm text-muted-foreground">{what}</p>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
