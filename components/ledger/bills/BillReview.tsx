"use client";

/**
 * One vendor bill: its typed header, the checks against it, and every line with
 * what it matched and how it was judged. Open lines take their decision inline.
 * While the AI reader is still working the page checks back every few seconds.
 */

import * as React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, CircleAlert, ExternalLink, FileText, Loader2, RefreshCw, TriangleAlert } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { postBillAction, rereadBillAction, updateBillHeaderAction, voidBillAction } from "@/actions/ledger/bills.action";
import { LEDGER_BASE_PATH } from "@/lib/ledger/config";
import { istDayKey } from "@/lib/ledger/dates";
import type { BillDetail } from "@/lib/ledger/vendorBills/queries.server";
import {
  BILL_TYPE_LABELS,
  LINE_STATUS_LABELS,
  OPEN_LINE_STATUSES,
  PAID_FROM_LABELS,
  READER_LABELS,
} from "@/lib/ledger/vendorBills/rules";

import { istDate, rupeesExact } from "../format";
import { ledgerFetch } from "../ledgerFetch";
import { BillStatusBadge } from "./BillsExplorer";
import { LineActions, useLedgerInvalidate } from "./LineActions";

const LEG: Record<string, string> = { MAIN: "Main", FIRST_MILE: "First mile", OFF_PLATFORM: "Manual invoice", NONE: "" };
const RESOLUTION: Record<string, string> = {
  ACCEPT_BILLED: "Billed amount accepted",
  DISPUTED_WITH_VENDOR: "Raised with the vendor",
  MATCHED_BY_HAND: "Matched by hand",
};

function useAction() {
  const invalidate = useLedgerInvalidate();
  const [pending, start] = React.useTransition();
  const act = (fn: () => Promise<{ ok: boolean; message: string }>, done?: () => void) =>
    start(async () => {
      const r = await fn();
      if (r.ok) {
        toast.success(r.message);
        invalidate();
        done?.();
      } else toast.error(r.message);
    });
  return { pending, act };
}

function ReasonButton({
  label,
  placeholder,
  variant = "outline",
  onSubmit,
}: {
  label: string;
  placeholder: string;
  variant?: "outline" | "destructive";
  onSubmit: (reason: string, done: () => void) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const [reason, setReason] = React.useState("");
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" variant={variant}>
          {label}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72 space-y-2" align="end">
        <Input autoFocus placeholder={placeholder} value={reason} onChange={(e) => setReason(e.target.value)} />
        <Button size="sm" className="w-full" disabled={reason.trim().length < 3} onClick={() => onSubmit(reason, () => setOpen(false))}>
          {label}
        </Button>
      </PopoverContent>
    </Popover>
  );
}

function PasteLinesDialog({ billId }: { billId: string }) {
  const [open, setOpen] = React.useState(false);
  const [text, setText] = React.useState("");
  const { pending, act } = useAction();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          Paste lines
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Replace the lines</DialogTitle>
          <DialogDescription>One per row: AWB, taxable, GST, total. Paste straight from Excel. The current lines are replaced.</DialogDescription>
        </DialogHeader>
        <Textarea rows={10} className="font-mono text-xs" value={text} onChange={(e) => setText(e.target.value)} />
        <DialogFooter>
          <Button disabled={pending || !text.trim()} onClick={() => act(() => rereadBillAction(billId, { mode: "paste", text }), () => setOpen(false))}>
            {pending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Read these lines
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EditHeaderDialog({ b }: { b: BillDetail }) {
  const [open, setOpen] = React.useState(false);
  const { pending, act } = useAction();
  const [f, setF] = React.useState({
    billNumber: b.billNumber,
    billDate: istDayKey(new Date(b.billDate)),
    dueDate: b.dueDate ? istDayKey(new Date(b.dueDate)) : "",
    taxableTotal: String(b.taxableTotal),
    gstTotal: String(b.gstTotal),
    billTotal: String(b.billTotal),
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  const fields: [keyof typeof f, string, string?][] = [
    ["billNumber", "Bill number"],
    ["billDate", "Bill date", "date"],
    ["taxableTotal", "Taxable total"],
    ["gstTotal", "GST total"],
    ["billTotal", "Bill total"],
    ["dueDate", "Due", "date"],
  ];
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          Correct header
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Correct the header</DialogTitle>
          <DialogDescription>For a typing slip. The checks run again on save.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          {fields.map(([k, label, type]) => (
            <div key={k} className="space-y-1.5">
              <Label htmlFor={`h-${k}`}>{label}</Label>
              <Input id={`h-${k}`} type={type ?? "text"} inputMode={type ? undefined : k === "billNumber" ? undefined : "decimal"} value={f[k]} onChange={set(k)} />
            </div>
          ))}
        </div>
        <DialogFooter>
          <Button disabled={pending} onClick={() => act(() => updateBillHeaderAction(b.id, f), () => setOpen(false))}>
            {pending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const FACTS = ["Vendor", "Kind", "Bill date", "Due", "Taxable", "GST", "Total", "Paid from"];

export function BillReview({ id }: { id: string }) {
  const query = useQuery({
    queryKey: ["ledger-bill", id],
    queryFn: ({ signal }) => ledgerFetch<BillDetail>(`/api/ledger/bills/${id}`, signal),
    staleTime: 5_000,
    refetchInterval: (q) => (q.state.data?.status === "READING" ? 4_000 : false),
  });
  const b = query.data;
  const { pending, act } = useAction();
  const editable = b && b.status !== "POSTED" && b.status !== "VOID";
  const checksOk = b ? b.checks.every((c) => c.ok || !c.blocking) : false;
  const open = b?.lines.filter((l) => OPEN_LINE_STATUSES.includes(l.status)).length ?? 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        {b ? (
          <>
            <h2 className="font-mono text-lg font-semibold">{b.billNumber}</h2>
            <BillStatusBadge status={b.status} />
            {b.file ? (
              <a href={b.file.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
                <FileText className="h-4 w-4" />
                {b.file.name ?? "Bill file"}
                <ExternalLink className="h-3 w-3" />
              </a>
            ) : null}
            <div className="ml-auto flex flex-wrap gap-2">
              {editable ? (
                <>
                  <EditHeaderDialog key={`${b.billNumber}${b.billTotal}`} b={b} />
                  <PasteLinesDialog billId={b.id} />
                  {b.file && (b.reader === "AI" || b.reader === "SHEET") ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={pending || b.status === "READING"}
                      onClick={() => act(() => rereadBillAction(b.id, b.reader === "AI" ? { mode: "ai" } : { mode: "sheet", mapping: null }))}
                    >
                      <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                      Read again
                    </Button>
                  ) : null}
                  {checksOk ? (
                    <Button size="sm" disabled={pending} onClick={() => act(() => postBillAction(b.id, null))}>
                      Post
                    </Button>
                  ) : (
                    <ReasonButton label="Post anyway" placeholder="Why it is right despite the checks" onSubmit={(r, done) => act(() => postBillAction(b.id, r), done)} />
                  )}
                </>
              ) : null}
              {b.status !== "VOID" ? (
                <ReasonButton label="Void" variant="destructive" placeholder="Why this bill is void" onSubmit={(r, done) => act(() => voidBillAction(b.id, r), done)} />
              ) : null}
            </div>
          </>
        ) : (
          <div className="flex h-9 w-full items-center gap-2">
            <Skeleton className="h-6 w-40" />
            <Skeleton className="h-5 w-20" />
            <Skeleton className="ml-auto h-8 w-72" />
          </div>
        )}
      </div>
      {query.isError ? <p className="text-sm text-destructive">{(query.error as Error).message}</p> : null}

      {b?.status === "READING" ? (
        <div className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm">
          <Loader2 className="h-4 w-4 animate-spin" /> The AI is reading the lines. This page updates by itself.
        </div>
      ) : null}
      {b?.readError ? (
        <div className="flex items-start gap-2 rounded-md border border-amber-300 px-3 py-2 text-sm text-amber-900 dark:text-amber-200">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" /> {b.readError}
        </div>
      ) : null}
      {b?.status === "VOID" ? <p className="text-sm text-muted-foreground">Void: {b.voidReason}</p> : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Header, as typed</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              {FACTS.map((label) => (
                <div key={label} className="min-w-0">
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="flex h-5 items-center truncate tabular-nums">
                    {!b ? (
                      <Skeleton className="h-3.5 w-24" />
                    ) : (
                      {
                        Vendor: b.vendorName,
                        Kind: BILL_TYPE_LABELS[b.type],
                        "Bill date": istDate(b.billDate),
                        Due: b.dueDate ? istDate(b.dueDate) : "",
                        Taxable: rupeesExact(b.taxableTotal),
                        GST: rupeesExact(b.gstTotal),
                        Total: rupeesExact(b.billTotal),
                        "Paid from": PAID_FROM_LABELS[b.paidFrom as keyof typeof PAID_FROM_LABELS],
                      }[label]
                    )}
                  </dd>
                </div>
              ))}
            </dl>
            {b ? (
              <p className="mt-3 text-xs text-muted-foreground">
                {READER_LABELS[b.reader]}. Uploaded by {b.createdByName ?? "someone"}
                {b.postedAt ? `, posted ${istDate(b.postedAt)} by ${b.postedByName ?? "the ledger"}` : ""}.
              </p>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Checks</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2">
              {(b?.checks.length ? b.checks : Array.from({ length: 7 }, () => null)).map((c, i) => (
                <li key={c?.key ?? i} className="flex h-9 items-start gap-2 text-sm">
                  {!c ? (
                    <Skeleton className="h-4 w-64" />
                  ) : (
                    <>
                      {c.ok ? (
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                      ) : c.blocking ? (
                        <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                      ) : (
                        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                      )}
                      <span className="min-w-0">
                        <span className="block leading-tight">{c.label}</span>
                        <span className="block truncate text-xs text-muted-foreground">{c.detail}</span>
                      </span>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>

      <div>
        <div className="mb-2 flex items-baseline gap-2">
          <h3 className="text-base font-semibold">Lines</h3>
          {b ? <Badge variant="secondary">{b.lines.length}</Badge> : null}
          {open ? <span className="text-xs text-amber-800 dark:text-amber-300">{open} need a decision</span> : null}
        </div>
        <div className="overflow-x-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>#</TableHead>
                <TableHead>AWB</TableHead>
                <TableHead>Shipment</TableHead>
                <TableHead className="text-right">Billed (ex GST)</TableHead>
                <TableHead className="text-right">Expected</TableHead>
                <TableHead className="text-right">Difference</TableHead>
                <TableHead>State</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {!b || b.status === "READING" ? (
                Array.from({ length: 8 }).map((_, i) => (
                  <TableRow key={i} className="h-12">
                    {Array.from({ length: 8 }).map((__, j) => (
                      <TableCell key={j}><Skeleton className="h-3.5 w-16" /></TableCell>
                    ))}
                  </TableRow>
                ))
              ) : b.lines.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="h-24 text-center text-sm text-muted-foreground">
                    No lines yet. Read again, or paste them.
                  </TableCell>
                </TableRow>
              ) : (
                b.lines.map((l) => (
                  <TableRow key={l.id} className="h-12">
                    <TableCell className="text-xs text-muted-foreground">{l.lineNo}</TableCell>
                    <TableCell className="font-mono text-xs">{l.awb}</TableCell>
                    <TableCell>
                      {l.shipmentId ? (
                        <Link
                          href={`/arena-dashboard/${l.shipmentMode === "DOMESTIC" ? "domestic-bookings" : "bookings"}/${l.shipmentId}`}
                          className="font-mono text-xs hover:underline"
                        >
                          {l.shipmentNumber}
                        </Link>
                      ) : l.offPlatform ? (
                        <span className="text-xs">Manual invoice</span>
                      ) : null}
                      <span className="block text-xs text-muted-foreground">
                        {[LEG[l.leg], l.customerName].filter(Boolean).join(" · ")}
                      </span>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{rupeesExact(l.taxable)}</TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">{l.expectedCost == null ? "" : rupeesExact(l.expectedCost)}</TableCell>
                    <TableCell
                      className={
                        l.variance && l.status === "DISPUTE"
                          ? "text-right tabular-nums text-red-700 dark:text-red-400"
                          : "text-right tabular-nums text-muted-foreground"
                      }
                    >
                      {l.variance == null ? "" : `${l.variance > 0 ? "+" : ""}${rupeesExact(l.variance)}`}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className="whitespace-nowrap font-normal">
                        {LINE_STATUS_LABELS[l.status]}
                      </Badge>
                      {l.resolution || l.note ? (
                        <span className="block max-w-[200px] truncate text-xs text-muted-foreground">
                          {[l.resolution ? RESOLUTION[l.resolution] : null, l.note].filter(Boolean).join(": ")}
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-right">
                      {b.status !== "VOID" ? <LineActions lineId={l.id} status={l.status} /> : null}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </div>

      <p className="text-xs text-muted-foreground">
        <Link href={`${LEDGER_BASE_PATH}/bills`} className="hover:underline">
          Back to all bills
        </Link>
      </p>
    </div>
  );
}
