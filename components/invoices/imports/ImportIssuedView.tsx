"use client";

/**
 * An issued import: what was issued, and PDFs for any range of it as one ZIP.
 *
 * PDFs are made in the background (prepareImportPdfs) and this screen polls
 * the batch for progress, so a 500-invoice range never ties up a request. When
 * the range is ready the ZIP downloads; anything that failed is counted and can
 * be started again, never dropped from the ZIP without a word.
 */

import * as React from "react";
import Link from "next/link";
import { Download, FileText, Loader2, RotateCw } from "lucide-react";
import { toast } from "sonner";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  getImportPdfProgressAction,
  requestImportPdfsAction,
} from "@/actions/invoices/invoiceImports.action";
import type { ImportedInvoiceRow, ImportPdfProgress } from "@/lib/invoices/import/queries";

import { rupees } from "./format";

const PAGE = 50;

export function ImportIssuedView({
  batchId,
  invoices,
  summary,
  initialPdf,
}: {
  batchId: string;
  invoices: ImportedInvoiceRow[];
  summary: {
    count: number;
    total: number;
    cost: number;
    margin: number;
    issuedAt: string | null;
    issuedByName: string | null;
  };
  initialPdf: ImportPdfProgress;
}) {
  const first = invoices[0];
  const last = invoices.at(-1);
  const bySeq = React.useMemo(() => new Map(invoices.map((i) => [i.sequence, i])), [invoices]);

  const [from, setFrom] = React.useState(first?.invoiceNumber ?? "");
  const [to, setTo] = React.useState(last?.invoiceNumber ?? "");
  const [pdf, setPdf] = React.useState(initialPdf);
  const [busy, setBusy] = React.useState(false);
  const [downloading, setDownloading] = React.useState(false);
  // The range the admin is waiting on, if any. A ref plus a flag rather than
  // state alone, so the poll callback reads the current value.
  const wantRef = React.useRef<{ from: number; to: number } | null>(null);
  const [waiting, setWaiting] = React.useState(false);
  const [page, setPage] = React.useState(0);

  const seqOf = (number: string) =>
    invoices.find((i) => i.invoiceNumber.toUpperCase() === number.trim().toUpperCase())?.sequence ?? null;
  const fromSeq = seqOf(from);
  const toSeq = seqOf(to);
  const rangeOk = fromSeq !== null && toSeq !== null && fromSeq <= toSeq;

  // Poll while a run is going. Two seconds is fast enough to feel live and
  // slow enough that a forgotten tab costs nothing.

  const download = React.useCallback(
    async (range: { from: number; to: number }) => {
      setDownloading(true);
      try {
        const res = await fetch(`/api/invoices/imports/${batchId}/zip?from=${range.from}&to=${range.to}`);
        if (!res.ok) {
          const j = (await res.json().catch(() => ({}))) as { error?: string };
          toast.error(j.error ?? "The ZIP could not be built. Try again.");
          return;
        }
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download =
          res.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "invoices.zip";
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
        toast.success("ZIP downloaded", { description: a.download });
      } catch {
        toast.error("The download did not finish. Check your connection and try again.");
      } finally {
        setDownloading(false);
      }
    },
    [batchId],
  );

  // Take in new progress. When the run the admin is waiting on finishes
  // cleanly, hand over the ZIP; when it finishes with failures, stop waiting
  // and let the error panel say so.
  const settle = React.useCallback(
    (next: ImportPdfProgress) => {
      setPdf(next);
      const want = wantRef.current;
      if (!want || next.status === "RUNNING") return;
      wantRef.current = null;
      setWaiting(false);
      if (next.status === "DONE" && next.failed === 0 && next.from === want.from && next.to === want.to) {
        void download(want);
      }
    },
    [download],
  );

  // Poll while a run is going. Two seconds is fast enough to feel live and
  // slow enough that a forgotten tab costs nothing.
  React.useEffect(() => {
    if (pdf.status !== "RUNNING") return;
    const t = setInterval(async () => {
      const res = await getImportPdfProgressAction(batchId);
      if (res.ok) settle(res.data);
    }, 2000);
    return () => clearInterval(t);
  }, [pdf.status, batchId, settle]);

  async function prepare() {
    if (!rangeOk) return;
    setBusy(true);
    const res = await requestImportPdfsAction(batchId, fromSeq!, toSeq!);
    setBusy(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    wantRef.current = { from: fromSeq!, to: toSeq! };
    setWaiting(true);
    settle(res.data);
  }

  const running = pdf.status === "RUNNING";
  const pct = pdf.total > 0 ? Math.round(((pdf.done + pdf.failed) / pdf.total) * 100) : 0;
  const pages = Math.max(1, Math.ceil(invoices.length / PAGE));
  const shown = invoices.slice(page * PAGE, page * PAGE + PAGE);

  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Invoices issued" value={String(summary.count)} note={first && last ? `${first.invoiceNumber} to ${last.invoiceNumber}` : null} />
        <Stat label="Billed, with GST" value={rupees(summary.total)} />
        <Stat label="Vendor cost" value={rupees(summary.cost)} />
        <Stat label="Your markup" value={rupees(summary.margin)} />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Download PDFs</CardTitle>
          <CardDescription>
            Pick a range by invoice number. PDFs not made yet are made first; ones
            already made are reused. They come as one ZIP.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="pdf-from">From</Label>
              <Input
                id="pdf-from"
                className="w-44 font-mono uppercase"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                list="import-invoice-numbers"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pdf-to">To</Label>
              <Input
                id="pdf-to"
                className="w-44 font-mono uppercase"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                list="import-invoice-numbers"
              />
            </div>
            <datalist id="import-invoice-numbers">
              {invoices.map((i) => (
                <option key={i.id} value={i.invoiceNumber} />
              ))}
            </datalist>
            <Button onClick={prepare} disabled={!rangeOk || busy || running || downloading}>
              {busy || downloading || waiting ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Download className="mr-2 h-4 w-4" />
              )}
              {downloading ? "Downloading" : "Download ZIP"}
            </Button>
            <span className="text-sm text-muted-foreground tabular-nums">
              {rangeOk ? `${toSeq! - fromSeq! + 1} invoices` : "Enter two invoice numbers from this import"}
            </span>
          </div>

          {running || (pdf.status !== "IDLE" && pdf.total > 0) ? (
            <div className="space-y-1.5">
              <Progress value={running ? pct : 100} aria-label="PDFs made" />
              <p className="text-sm text-muted-foreground tabular-nums">
                {running
                  ? `Making PDFs: ${pdf.done + pdf.failed} of ${pdf.total}`
                  : `Last run: ${pdf.done} made${pdf.failed ? `, ${pdf.failed} failed` : ""}`}
                {pdf.from !== null && pdf.to !== null && bySeq.get(pdf.from) && bySeq.get(pdf.to)
                  ? ` (${bySeq.get(pdf.from)!.invoiceNumber} to ${bySeq.get(pdf.to)!.invoiceNumber})`
                  : null}
              </p>
            </div>
          ) : null}

          {pdf.error && !running ? (
            <Alert variant="destructive">
              <AlertDescription className="flex flex-wrap items-center gap-3">
                <span>{pdf.error}</span>
                <Button size="sm" variant="outline" onClick={prepare} disabled={!rangeOk || busy}>
                  <RotateCw className="mr-2 h-3.5 w-3.5" />
                  Start again
                </Button>
              </AlertDescription>
            </Alert>
          ) : null}
        </CardContent>
      </Card>

      <Card className="overflow-hidden py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Invoice</TableHead>
              <TableHead>Row</TableHead>
              <TableHead>Bill to</TableHead>
              <TableHead>Consignee</TableHead>
              <TableHead className="text-right">Total</TableHead>
              <TableHead className="w-24">PDF</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((i) => (
              <TableRow key={i.id}>
                <TableCell>
                  <Link
                    href={`/arena-dashboard/invoices/manual/${i.id}`}
                    className="font-medium tabular-nums underline-offset-4 hover:underline"
                  >
                    {i.invoiceNumber}
                  </Link>
                  {i.status !== "ISSUED" ? (
                    <span className="ml-2 text-xs text-muted-foreground">{i.status.toLowerCase()}</span>
                  ) : null}
                </TableCell>
                <TableCell className="tabular-nums">{i.sheetRow ?? "-"}</TableCell>
                <TableCell className="max-w-[220px] truncate">{i.partyName}</TableCell>
                <TableCell className="max-w-[220px] truncate">{i.consignee ?? "-"}</TableCell>
                <TableCell className="text-right tabular-nums">{rupees(i.total)}</TableCell>
                <TableCell>
                  <a
                    href={`/api/invoices/manual-pdf/${i.id}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-sm underline-offset-4 hover:underline"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    {i.hasPdf ? "Open" : "Make"}
                  </a>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
      {pages > 1 ? (
        <div className="flex items-center justify-end gap-2 text-sm">
          <span className="text-muted-foreground tabular-nums">
            {page * PAGE + 1} to {Math.min(invoices.length, page * PAGE + PAGE)} of {invoices.length}
          </span>
          <Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage(page - 1)}>
            Previous
          </Button>
          <Button size="sm" variant="outline" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>
            Next
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note?: string | null }) {
  return (
    <Card>
      <CardContent className="pt-6">
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className="mt-1 text-xl font-semibold tabular-nums">{value}</p>
        {note ? <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">{note}</p> : null}
      </CardContent>
    </Card>
  );
}
