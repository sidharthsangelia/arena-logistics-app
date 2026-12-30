"use client";

/**
 * Upload a vendor bill (docs/adminLedger.md section 6), target under a minute:
 *
 *   1. Pick the vendor. Its terms, TDS, how it is paid and how its bills come
 *      in fill in by themselves.
 *   2. Pick invoice, credit note or debit note.
 *   3. Type the header: number, date, taxable, GST, total (worked out from
 *      the other two), due date (from the terms).
 *   4. Attach the PDF or statement, or paste the lines.
 *
 * The typed totals are the checksum the lines must add up to.
 */

import * as React from "react";
import { useRouter } from "next/navigation";
import { Loader2, Upload } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { LEDGER_BASE_PATH } from "@/lib/ledger/config";
import { istDayKey } from "@/lib/ledger/dates";
import {
  BILL_TYPE_LABELS,
  PAID_FROM_LABELS,
  READER_LABELS,
  type BillReader,
  type BillType,
  type SheetMapping,
} from "@/lib/ledger/vendorBills/rules";

import { useLedgerInvalidate } from "./LineActions";
import { useVendors } from "../vendors/VendorsExplorer";

type PaidFrom = keyof typeof PAID_FROM_LABELS;

function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function Field({ label, htmlFor, children, hint }: { label: string; htmlFor: string; children: React.ReactNode; hint?: string }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      <p className="min-h-4 text-xs text-muted-foreground">{hint ?? ""}</p>
    </div>
  );
}

export function BillUploadForm({ skeleton = false }: { skeleton?: boolean }) {
  const router = useRouter();
  const invalidate = useLedgerInvalidate();
  const vendorsQ = useVendors(!skeleton);
  const vendors = vendorsQ.data?.vendors.filter((v) => v.active) ?? null;

  const today = istDayKey(new Date());
  const [vendorId, setVendorId] = React.useState("");
  const [type, setType] = React.useState<BillType>("INVOICE");
  const [billNumber, setBillNumber] = React.useState("");
  const [billDate, setBillDate] = React.useState(today);
  const [periodFrom, setPeriodFrom] = React.useState("");
  const [periodTo, setPeriodTo] = React.useState("");
  const [taxable, setTaxable] = React.useState("");
  const [gst, setGst] = React.useState("");
  const [total, setTotal] = React.useState("");
  const [totalTouched, setTotalTouched] = React.useState(false);
  const [dueDate, setDueDate] = React.useState("");
  const [paidFrom, setPaidFrom] = React.useState<PaidFrom>("UNPAID");
  const [reader, setReader] = React.useState<BillReader>("AI");
  const [file, setFile] = React.useState<File | null>(null);
  const [pasted, setPasted] = React.useState("");
  const [headers, setHeaders] = React.useState<string[] | null>(null);
  const [mapping, setMapping] = React.useState<SheetMapping | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const vendor = vendors?.find((v) => v.id === vendorId);

  // Picking the vendor fills in everything it decides.
  const pickVendor = (id: string) => {
    setVendorId(id);
    const v = vendors?.find((x) => x.id === id);
    if (!v) return;
    const prepaid = v.paymentMode === "PREPAID";
    setPaidFrom(prepaid ? "VENDOR_WALLET" : "UNPAID");
    setReader(v.reader);
    setDueDate(prepaid ? "" : addDays(billDate, v.paymentTermsDays));
    setHeaders(null);
    setMapping(null);
  };

  const autoTotal = (t: string, g: string) => {
    const n = Number(t || 0) + Number(g || 0);
    if (!totalTouched && Number.isFinite(n) && (t || g)) setTotal(n.toFixed(2));
  };

  async function submit() {
    setError(null);
    if (!vendorId) return setError("Pick the vendor.");
    setBusy(true);
    try {
      const form = new FormData();
      const fields: Record<string, string> = {
        vendorId,
        type,
        billNumber,
        billDate,
        periodFrom,
        periodTo,
        dueDate,
        taxableTotal: taxable || "0",
        gstTotal: gst || "0",
        billTotal: total || "0",
        tdsAmount: "0",
        paidFrom,
        reader,
        pasted,
        mapping: mapping ? JSON.stringify(mapping) : "",
      };
      for (const [k, v] of Object.entries(fields)) form.set(k, v);
      if (file) form.set("file", file);

      const res = await fetch("/api/ledger/bills", { method: "POST", body: form });
      if (res.status === 401) return window.location.reload();
      const body = (await res.json().catch(() => ({}))) as {
        id?: string;
        error?: string;
        headers?: string[];
        billId?: string;
        warnings?: string[];
        reading?: boolean;
      };
      if (!res.ok) {
        if (body.headers) {
          setHeaders(body.headers);
          setMapping({ awb: "", taxable: "", gst: [], total: null });
        }
        setError(body.error ?? "Could not save the bill.");
        if (res.status === 409 && body.billId) {
          toast.error(body.error ?? "Already in the ledger", {
            action: { label: "Open it", onClick: () => router.push(`${LEDGER_BASE_PATH}/bills/${body.billId}`) },
          });
        }
        return;
      }
      invalidate();
      toast.success(body.reading ? "Saved. The AI is reading the lines; this takes a minute or two." : "Saved and read.");
      if (body.warnings?.length) toast.message(`${body.warnings.length} rows skipped: ${body.warnings[0]}`);
      router.push(`${LEDGER_BASE_PATH}/bills/${body.id}`);
    } catch {
      setError("Could not reach the server. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const fileAccept = reader === "AI" ? ".pdf" : reader === "SHEET" ? ".xlsx,.csv" : ".pdf,.xlsx,.csv";
  const disabled = skeleton || busy;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">From the bill&apos;s header</CardTitle>
          <CardDescription>The lines must add up to these totals before the bill posts.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
          <Field label="Vendor" htmlFor="b-vendor">
            {vendors ? (
              <Select value={vendorId} onValueChange={pickVendor} disabled={disabled}>
                <SelectTrigger id="b-vendor" className="w-full">
                  <SelectValue placeholder="Pick the vendor" />
                </SelectTrigger>
                <SelectContent>
                  {vendors.map((v) => (
                    <SelectItem key={v.id} value={v.id}>
                      {v.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <Skeleton className="h-9 w-full" />
            )}
          </Field>
          <Field label="Kind" htmlFor="b-type">
            <RadioGroup
              id="b-type"
              value={type}
              onValueChange={(v) => setType(v as BillType)}
              className="flex h-9 items-center gap-4"
              disabled={disabled}
            >
              {(Object.keys(BILL_TYPE_LABELS) as BillType[]).map((t) => (
                <div key={t} className="flex items-center gap-1.5">
                  <RadioGroupItem value={t} id={`b-type-${t}`} />
                  <Label htmlFor={`b-type-${t}`} className="text-sm font-normal">
                    {BILL_TYPE_LABELS[t]}
                  </Label>
                </div>
              ))}
            </RadioGroup>
          </Field>
          <Field label="Bill number" htmlFor="b-number">
            <Input id="b-number" value={billNumber} onChange={(e) => setBillNumber(e.target.value)} disabled={disabled} />
          </Field>
          <Field label="Bill date" htmlFor="b-date">
            <Input
              id="b-date"
              type="date"
              value={billDate}
              disabled={disabled}
              onChange={(e) => {
                setBillDate(e.target.value);
                if (vendor && vendor.paymentMode === "CREDIT" && e.target.value) setDueDate(addDays(e.target.value, vendor.paymentTermsDays));
              }}
            />
          </Field>
          <Field label="Taxable total" htmlFor="b-taxable">
            <Input
              id="b-taxable"
              inputMode="decimal"
              value={taxable}
              disabled={disabled}
              onChange={(e) => {
                setTaxable(e.target.value);
                autoTotal(e.target.value, gst);
              }}
            />
          </Field>
          <Field label="GST total" htmlFor="b-gst">
            <Input
              id="b-gst"
              inputMode="decimal"
              value={gst}
              disabled={disabled}
              onChange={(e) => {
                setGst(e.target.value);
                autoTotal(taxable, e.target.value);
              }}
            />
          </Field>
          <Field label="Bill total" htmlFor="b-total" hint={totalTouched ? "Typed" : "Taxable plus GST; change it if the bill differs"}>
            <Input
              id="b-total"
              inputMode="decimal"
              value={total}
              disabled={disabled}
              onChange={(e) => {
                setTotal(e.target.value);
                setTotalTouched(true);
              }}
            />
          </Field>
          <Field label="Paid from" htmlFor="b-paid">
            <Select value={paidFrom} onValueChange={(v) => setPaidFrom(v as PaidFrom)} disabled={disabled}>
              <SelectTrigger id="b-paid" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(PAID_FROM_LABELS) as PaidFrom[]).map((p) => (
                  <SelectItem key={p} value={p}>
                    {PAID_FROM_LABELS[p]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          {paidFrom === "UNPAID" ? (
            <Field label="Due" htmlFor="b-due" hint={vendor ? `${vendor.paymentTermsDays} days from the bill date` : undefined}>
              <Input id="b-due" type="date" value={dueDate} disabled={disabled} onChange={(e) => setDueDate(e.target.value)} />
            </Field>
          ) : null}
          <Field label="Period from (optional)" htmlFor="b-pf">
            <Input id="b-pf" type="date" value={periodFrom} disabled={disabled} onChange={(e) => setPeriodFrom(e.target.value)} />
          </Field>
          <Field label="Period to (optional)" htmlFor="b-pt">
            <Input id="b-pt" type="date" value={periodTo} disabled={disabled} onChange={(e) => setPeriodTo(e.target.value)} />
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">The lines</CardTitle>
          <CardDescription>Only AWB lines are read. Each is matched to its shipment.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Field label="Read from" htmlFor="b-reader">
            <Select value={reader} onValueChange={(v) => { setReader(v as BillReader); setHeaders(null); setMapping(null); }} disabled={disabled}>
              <SelectTrigger id="b-reader" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(READER_LABELS) as BillReader[]).map((r) => (
                  <SelectItem key={r} value={r}>
                    {READER_LABELS[r]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>

          <Field
            label={reader === "MANUAL" ? "Bill file (optional, kept for the record)" : "Bill file"}
            htmlFor="b-file"
            hint={reader === "AI" ? "PDF" : reader === "SHEET" ? "Excel (.xlsx) or CSV" : undefined}
          >
            <Input
              id="b-file"
              type="file"
              accept={fileAccept}
              disabled={disabled}
              onChange={(e) => {
                setFile(e.target.files?.[0] ?? null);
                setHeaders(null);
                setMapping(null);
              }}
            />
          </Field>

          {reader === "MANUAL" ? (
            <Field label="Lines" htmlFor="b-paste" hint="One per row: AWB, taxable, GST, total. Paste straight from Excel.">
              <Textarea
                id="b-paste"
                rows={8}
                className="font-mono text-xs"
                value={pasted}
                disabled={disabled}
                onChange={(e) => setPasted(e.target.value)}
              />
            </Field>
          ) : null}

          {reader === "SHEET" && headers && mapping ? (
            <div className="space-y-2 rounded-md border p-3">
              <p className="text-sm font-medium">Which columns hold what?</p>
              <p className="text-xs text-muted-foreground">Saved for this vendor, so next time it is read straight away.</p>
              {(
                [
                  ["awb", "AWB"],
                  ["taxable", "Taxable"],
                  ["total", "Total (optional)"],
                ] as const
              ).map(([k, label]) => (
                <div key={k} className="grid grid-cols-[110px_1fr] items-center gap-2">
                  <Label className="text-xs">{label}</Label>
                  <Select
                    value={(mapping[k] as string | null) ?? "__none"}
                    onValueChange={(v) => setMapping((m) => ({ ...m!, [k]: v === "__none" ? (k === "total" ? null : "") : v }))}
                  >
                    <SelectTrigger className="h-8 w-full">
                      <SelectValue placeholder="Pick a column" />
                    </SelectTrigger>
                    <SelectContent>
                      {k === "total" ? <SelectItem value="__none">Taxable plus GST</SelectItem> : null}
                      {headers.map((h) => (
                        <SelectItem key={h} value={h}>
                          {h}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ))}
              <div className="grid grid-cols-[110px_1fr] items-center gap-2">
                <Label className="text-xs">GST</Label>
                <Select
                  value={mapping.gst[0] ?? "__none"}
                  onValueChange={(v) => setMapping((m) => ({ ...m!, gst: v === "__none" ? [] : [v] }))}
                >
                  <SelectTrigger className="h-8 w-full">
                    <SelectValue placeholder="Pick a column" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none">No GST column</SelectItem>
                    {headers.map((h) => (
                      <SelectItem key={h} value={h}>
                        {h}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          ) : null}

          <p aria-live="polite" className="min-h-5 text-sm text-destructive">
            {error ?? ""}
          </p>
          <Button className="w-full" onClick={submit} disabled={disabled || !vendorId || !billNumber || !(Number(total) > 0)}>
            {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Upload className="mr-2 h-4 w-4" />}
            Save and read
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
