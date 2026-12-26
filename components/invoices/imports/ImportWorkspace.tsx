"use client";

/**
 * The review screen for one import, before it is issued.
 *
 * Everything the admin changes is derived in the browser with the same code
 * the server issues with (lib/invoices/import/derive.ts), so totals and
 * problems update as they type. Changes save themselves. Issue flushes any
 * pending save, then sends the count and total the admin is looking at; the
 * server re-derives and refuses if they differ.
 */

import * as React from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, CheckCircle2, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  discardImportBatchAction,
  issueImportBatchAction,
  saveImportColumnsAction,
  saveImportSettingsAction,
} from "@/actions/invoices/invoiceImports.action";
import {
  type ImportAssignment,
  type ImportColumnConfig,
  type ImportPartyInfo,
} from "@/lib/invoices/import/config";
import { deriveImport, readMoney } from "@/lib/invoices/import/derive";
import type { ImportBatchReview } from "@/lib/invoices/import/queries";
import { PAYMENT_TERMS } from "@/lib/invoices/manual/config";

import { ImportAssignmentsPanel } from "./ImportAssignmentsPanel";
import { ImportColumnsPanel } from "./ImportColumnsPanel";
import { ImportRowsPanel } from "./ImportRowsPanel";
import { rupees, useAutosave } from "./format";

const TERMS = PAYMENT_TERMS.filter((t) => t.days !== null);

export function ImportWorkspace({ review }: { review: ImportBatchReview }) {
  const router = useRouter();
  const editable = review.status === "DRAFT" || (review.status === "FAILED" && !review.reserved);

  const [columns, setColumns] = React.useState<ImportColumnConfig[]>(review.columns);
  const [assignments, setAssignments] = React.useState<ImportAssignment[]>(review.assignments);
  const [excluded, setExcluded] = React.useState<number[]>(review.excludedRows);
  const [issueDate, setIssueDate] = React.useState(review.issueDate?.slice(0, 10) ?? "");
  const [terms, setTerms] = React.useState(review.paymentTerms ?? "NET_30");
  const [parties, setParties] = React.useState<Record<string, ImportPartyInfo>>(review.parties);
  const [confirming, setConfirming] = React.useState(false);
  const [issuing, setIssuing] = React.useState(false);
  const [discarding, setDiscarding] = React.useState(false);

  const derived = React.useMemo(
    () =>
      deriveImport({
        rows: review.rows,
        columns,
        keyHeader: review.profile.keyHeader,
        assignments,
        excludedRows: excluded,
        parties,
        alreadyBilled: review.alreadyBilled,
        issueDate: issueDate ? new Date(issueDate).toISOString() : null,
      }),
    [review.rows, review.profile.keyHeader, review.alreadyBilled, columns, assignments, excluded, parties, issueDate],
  );

  // What has a value somewhere in the file, for hiding empty columns and for
  // offering markup only on charges that are actually billed.
  const { samples, filled } = React.useMemo(() => {
    const samples: Record<string, string | number | null> = {};
    const filled = new Set<string>();
    for (const h of review.headers) {
      for (const r of review.rows) {
        const v = r.raw[h];
        if (v === null || v === undefined || v === "") continue;
        if (!(h in samples)) samples[h] = v;
        if (typeof v === "string" || readMoney(v) !== 0) {
          filled.add(h);
          break;
        }
      }
    }
    return { samples, filled };
  }, [review.headers, review.rows]);

  const billedCharges = columns.filter((c) => c.role === "charge" && filled.has(c.header));

  const settings = React.useMemo(
    () => ({
      assignments,
      excludedRows: excluded,
      issueDate: issueDate || null,
      paymentTerms: terms,
    }),
    [assignments, excluded, issueDate, terms],
  );

  const columnSave = useAutosave(columns, (c) => saveImportColumnsAction(review.id, c), {
    enabled: editable,
  });
  const settingsSave = useAutosave(settings, (s) => saveImportSettingsAction(review.id, s), {
    enabled: editable,
  });
  const saveStatus =
    columnSave.status === "error" || settingsSave.status === "error"
      ? "error"
      : columnSave.status === "saving" || settingsSave.status === "saving"
        ? "saving"
        : columnSave.status === "saved" || settingsSave.status === "saved"
          ? "saved"
          : "idle";

  function exclude(rows: number[]) {
    setExcluded((cur) => [...new Set([...cur, ...rows])].sort((a, b) => a - b));
  }
  function include(rows: number[]) {
    const drop = new Set(rows);
    setExcluded((cur) => cur.filter((r) => !drop.has(r)));
  }

  async function issue() {
    setIssuing(true);
    try {
      const saved = (await columnSave.flush()) && (await settingsSave.flush());
      if (!saved) {
        toast.error("Your latest changes did not save, so nothing was issued. Try again.");
        return;
      }
      const res = await issueImportBatchAction(review.id, {
        count: derived.counts.included,
        taxable: derived.totals.taxable,
      });
      if (!res.ok) {
        toast.error(res.error);
        router.refresh();
        return;
      }
      toast.success(
        `Issued ${res.data.count} invoices, ${res.data.firstNumber} to ${res.data.lastNumber}.`,
      );
      router.refresh();
    } finally {
      setIssuing(false);
      setConfirming(false);
    }
  }

  async function discard() {
    setDiscarding(true);
    const res = await discardImportBatchAction(review.id);
    setDiscarding(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success("Import discarded. Nothing was issued.");
    router.push("/arena-dashboard/invoices/imports");
  }

  const t = derived.totals;

  return (
    <div className="space-y-6">
      {review.parseNotes.length > 0 ? (
        <Alert>
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>While reading the file</AlertTitle>
          <AlertDescription>
            <ul className="list-disc pl-4">
              {review.parseNotes.map((n, i) => (
                <li key={i}>{n.message}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      ) : null}

      {review.status === "FAILED" && review.error ? (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>The last attempt to issue stopped</AlertTitle>
          <AlertDescription>
            <p>{review.error}</p>
            {review.reserved ? (
              <p className="mt-1">
                Numbers {review.reserved.firstNumber} to {review.reserved.lastNumber} are kept
                for this import so the series has no gap. Issue again to use them. The
                setup is locked until then.
              </p>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : review.error && editable ? (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>The last attempt to issue stopped</AlertTitle>
          <AlertDescription>{review.error} Nothing was numbered.</AlertDescription>
        </Alert>
      ) : null}

      {/* ── summary and issue ─────────────────────────────────────────── */}
      <Card>
        <CardContent className="space-y-5 pt-6">
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
            <Figure label="Invoices" value={String(derived.counts.included)} note={derived.counts.excluded ? `${derived.counts.excluded} left out` : `of ${derived.counts.total} rows`} />
            <Figure label="Vendor cost" value={rupees(t.cost)} />
            <Figure label="Your markup" value={rupees(t.margin)} />
            <Figure label="Before GST" value={rupees(t.taxable)} />
            <Figure label="GST (about)" value={rupees(t.gst)} />
            <Figure label="Total (about)" value={rupees(t.total)} strong />
          </dl>

          <div className="flex flex-wrap items-end gap-3 border-t pt-5">
            <div className="space-y-1.5">
              <Label htmlFor="issue-date">Invoice date</Label>
              <Input
                id="issue-date"
                type="date"
                className="w-44"
                value={issueDate}
                disabled={!editable}
                onChange={(e) => setIssueDate(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Payment terms</Label>
              <Select value={terms} onValueChange={setTerms} disabled={!editable}>
                <SelectTrigger className="w-40">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TERMS.map((term) => (
                    <SelectItem key={term.value} value={term.value}>
                      {term.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <p className="text-sm text-muted-foreground sm:ml-auto">
              {saveStatus === "saving" ? (
                <span className="inline-flex items-center gap-1.5">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Saving
                </span>
              ) : saveStatus === "error" ? (
                <span className="text-destructive">
                  {columnSave.error ?? settingsSave.error}
                </span>
              ) : saveStatus === "saved" ? (
                "All changes saved"
              ) : null}
            </p>
            {editable ? (
              <Button variant="ghost" onClick={discard} disabled={discarding || issuing}>
                <Trash2 className="mr-2 h-4 w-4" />
                Discard
              </Button>
            ) : null}
            <Button
              onClick={() => setConfirming(true)}
              disabled={!derived.ready || issuing || saveStatus === "error" || (!editable && !review.reserved)}
            >
              {review.reserved ? "Issue again" : `Issue ${derived.counts.included} invoices`}
            </Button>
          </div>

          {derived.blockers.length > 0 ? (
            <div className="space-y-1 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm">
              <p className="font-medium text-destructive">Before you can issue</p>
              <ul className="list-disc space-y-0.5 pl-5">
                {derived.blockers.map((b, i) => (
                  <li key={i}>{b}</li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <CheckCircle2 className="h-4 w-4" />
              Ready to issue.
              {derived.counts.withWarnings > 0
                ? ` ${derived.counts.withWarnings} ${derived.counts.withWarnings === 1 ? "row has a warning" : "rows have warnings"}; they do not stop the issue but are worth a look.`
                : null}
            </p>
          )}
        </CardContent>
      </Card>

      <Tabs defaultValue={derived.undecidedWithValues.length > 0 ? "columns" : "customers"}>
        <TabsList>
          <TabsTrigger value="columns">Columns</TabsTrigger>
          <TabsTrigger value="customers">Customers and markup</TabsTrigger>
          <TabsTrigger value="rows">Rows</TabsTrigger>
        </TabsList>
        <TabsContent value="columns" className="mt-4">
          <ImportColumnsPanel
            columns={columns}
            samples={samples}
            filled={filled}
            keyHeader={review.profile.keyHeader}
            editable={editable}
            onChange={setColumns}
          />
        </TabsContent>
        <TabsContent value="customers" className="mt-4">
          <ImportAssignmentsPanel
            assignments={assignments}
            derived={derived}
            chargeColumns={billedCharges}
            parties={parties}
            defaultMargins={review.profile.lastMarginRules}
            editable={editable}
            onChange={setAssignments}
            onParty={(p) => setParties((cur) => ({ ...cur, [p.id]: p }))}
            onExclude={exclude}
          />
        </TabsContent>
        <TabsContent value="rows" className="mt-4">
          <ImportRowsPanel
            derived={derived}
            keyHeader={review.profile.keyHeader}
            editable={editable}
            onToggle={(row, on) => (on ? include([row]) : exclude([row]))}
            onExclude={exclude}
            onInclude={include}
          />
        </TabsContent>
      </Tabs>

      <AlertDialog open={confirming} onOpenChange={(o) => !issuing && setConfirming(o)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Issue {derived.counts.included} invoices?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                <p>
                  {review.reserved
                    ? `They take the numbers already kept for this import, ${review.reserved.firstNumber} to ${review.reserved.lastNumber}.`
                    : "They are numbered in one unbroken run from the next free invoice number."}{" "}
                  Total {rupees(t.total)} including GST, of which your markup is {rupees(t.margin)}.
                </p>
                <p>
                  Issued invoices cannot be un-issued. A single invoice can still be
                  corrected or cancelled from its own page.
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={issuing}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                void issue();
              }}
              disabled={issuing}
            >
              {issuing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              {issuing ? "Issuing" : "Issue invoices"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function Figure({
  label,
  value,
  note,
  strong,
}: {
  label: string;
  value: string;
  note?: string;
  strong?: boolean;
}) {
  return (
    <div>
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className={`mt-1 tabular-nums ${strong ? "text-lg font-semibold" : "text-lg"}`}>{value}</dd>
      {note ? <dd className="text-xs text-muted-foreground">{note}</dd> : null}
    </div>
  );
}
