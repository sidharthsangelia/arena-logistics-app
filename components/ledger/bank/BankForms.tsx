"use client";

/**
 * Bank page dialogs: add or edit an account, and upload a statement (with the
 * column picker when the layout cannot be guessed).
 */

import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, Upload } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { saveBankAccountAction } from "@/actions/ledger/bank.action";
import type { AccountPosition } from "@/lib/ledger/bank/bank.server";
import type { ColumnMapping } from "@/lib/ledger/bank/statement";
import { istDayKey } from "@/lib/ledger/dates";

export function useBankInvalidate() {
  const qc = useQueryClient();
  return React.useCallback(() => {
    for (const k of ["ledger-bank", "ledger-bank-lines", "ledger-inbox"]) void qc.invalidateQueries({ queryKey: [k] });
  }, [qc]);
}

function Field({ label, htmlFor, children, hint }: { label: string; htmlFor: string; children: React.ReactNode; hint?: string }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export function AccountDialog({ account, trigger }: { account?: AccountPosition; trigger: React.ReactNode }) {
  const invalidate = useBankInvalidate();
  const [open, setOpen] = React.useState(false);
  const [pending, start] = React.useTransition();
  const [f, setF] = React.useState({
    kind: account?.kind ?? "BANK",
    name: account?.name ?? "",
    bankName: account?.bankName ?? "",
    last4: account?.last4 ?? "",
    openingBalance: account ? String(account.openingBalance) : "",
    openingDate: account ? istDayKey(new Date(account.openingDate)) : "2026-04-01",
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{account ? "Edit account" : "Add an account"}</DialogTitle>
          <DialogDescription>
            The opening balance is the one on the statement for the opening date. Everything after comes from statements, or for cash, from cash collections and deposits.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Kind" htmlFor="a-kind">
            <Select value={f.kind} onValueChange={(v) => setF((x) => ({ ...x, kind: v as "BANK" | "CASH" }))} disabled={Boolean(account)}>
              <SelectTrigger id="a-kind" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="BANK">Bank account</SelectItem>
                <SelectItem value="CASH">Cash in hand</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field label="Name" htmlFor="a-name">
            <Input id="a-name" placeholder={f.kind === "CASH" ? "Office cash" : "HDFC current"} value={f.name} onChange={set("name")} />
          </Field>
          {f.kind === "BANK" ? (
            <>
              <Field label="Bank" htmlFor="a-bank">
                <Input id="a-bank" value={f.bankName} onChange={set("bankName")} />
              </Field>
              <Field label="Last 4 digits" htmlFor="a-last4">
                <Input id="a-last4" inputMode="numeric" maxLength={4} value={f.last4} onChange={set("last4")} />
              </Field>
            </>
          ) : null}
          <Field label="Opening balance" htmlFor="a-ob">
            <Input id="a-ob" inputMode="decimal" value={f.openingBalance} onChange={set("openingBalance")} />
          </Field>
          <Field label="On" htmlFor="a-od" hint="Lines before this date are skipped">
            <Input id="a-od" type="date" value={f.openingDate} onChange={set("openingDate")} />
          </Field>
        </div>
        <DialogFooter>
          <Button
            disabled={pending || f.name.trim().length < 2 || f.openingBalance === ""}
            onClick={() =>
              start(async () => {
                const r = await saveBankAccountAction(account?.id ?? null, f);
                if (r.ok) {
                  toast.success(r.message);
                  invalidate();
                  setOpen(false);
                } else toast.error(r.message);
              })
            }
          >
            {pending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const MAP_FIELDS: { key: keyof ColumnMapping; label: string; optional?: boolean }[] = [
  { key: "date", label: "Date" },
  { key: "description", label: "Narration" },
  { key: "reference", label: "Reference / cheque no.", optional: true },
  { key: "debit", label: "Money out (withdrawal)", optional: true },
  { key: "credit", label: "Money in (deposit)", optional: true },
  { key: "amount", label: "Single amount column", optional: true },
  { key: "drCr", label: "Dr/Cr column", optional: true },
  { key: "balance", label: "Balance", optional: true },
];

export function UploadStatementDialog({ accounts }: { accounts: AccountPosition[] }) {
  const invalidate = useBankInvalidate();
  const banks = accounts.filter((a) => a.kind === "BANK");
  const [open, setOpen] = React.useState(false);
  const [accountId, setAccountId] = React.useState(banks[0]?.id ?? "");
  const [file, setFile] = React.useState<File | null>(null);
  const [headers, setHeaders] = React.useState<string[] | null>(null);
  const [mapping, setMapping] = React.useState<ColumnMapping | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function submit() {
    if (!file || !accountId) return;
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.set("accountId", accountId);
      form.set("file", file);
      if (mapping) form.set("mapping", JSON.stringify(mapping));
      const res = await fetch("/api/ledger/bank/statements", { method: "POST", body: form });
      if (res.status === 401) return window.location.reload();
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        headers?: string[] | null;
        rowsRead?: number;
        rowsNew?: number;
        rowsMatched?: number;
        warnings?: string[];
        balanceCheck?: { statement: number; ledger: number } | null;
      };
      if (!res.ok) {
        setError(body.error ?? "Could not read the statement.");
        if (body.headers?.length) {
          setHeaders(body.headers);
          setMapping(
            (m) =>
              m ?? { date: "", description: "", reference: null, debit: null, credit: null, amount: null, drCr: null, balance: null, dateOrder: "DMY" },
          );
        }
        return;
      }
      invalidate();
      toast.success(`${body.rowsRead} lines read, ${body.rowsNew} new, ${body.rowsMatched} matched.`);
      const bc = body.balanceCheck;
      if (bc && Math.abs(bc.statement - bc.ledger) > 1) {
        toast.warning(
          `The statement ends at ₹${bc.statement.toLocaleString("en-IN")} but the ledger works out ₹${bc.ledger.toLocaleString("en-IN")}. A statement may be missing, or the opening balance is off.`,
        );
      }
      setOpen(false);
      setFile(null);
      setHeaders(null);
      setMapping(null);
    } catch {
      setError("Could not reach the server. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button disabled={banks.length === 0}>
          <Upload className="mr-2 h-4 w-4" />
          Upload statement
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Upload a bank statement</DialogTitle>
          <DialogDescription>
            Download it from netbanking as Excel (.xlsx) or CSV. Overlapping periods are fine: rows already in are skipped. The file is read, not stored.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Field label="Account" htmlFor="s-acc">
            <Select value={accountId} onValueChange={(v) => { setAccountId(v); setHeaders(null); setMapping(null); }}>
              <SelectTrigger id="s-acc" className="w-full">
                <SelectValue placeholder="Pick the account" />
              </SelectTrigger>
              <SelectContent>
                {banks.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.name}
                    {a.last4 ? ` (${a.last4})` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Statement file" htmlFor="s-file">
            <Input id="s-file" type="file" accept=".xlsx,.csv,.txt" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setHeaders(null); setMapping(null); }} />
          </Field>

          {headers && mapping ? (
            <div className="space-y-2 rounded-md border p-3">
              <p className="text-sm font-medium">Which column is which?</p>
              <p className="text-xs text-muted-foreground">Saved for this account. Use either the two money columns or the single amount column.</p>
              {MAP_FIELDS.map((fld) => (
                <div key={fld.key} className="grid grid-cols-[150px_1fr] items-center gap-2">
                  <Label className="text-xs">{fld.label}</Label>
                  <Select
                    value={(mapping[fld.key] as string | null) || "__none"}
                    onValueChange={(v) => setMapping((m) => ({ ...m!, [fld.key]: v === "__none" ? (fld.optional ? null : "") : v }))}
                  >
                    <SelectTrigger className="h-8 w-full">
                      <SelectValue placeholder="Pick a column" />
                    </SelectTrigger>
                    <SelectContent>
                      {fld.optional ? <SelectItem value="__none">Not in this statement</SelectItem> : null}
                      {headers.map((h) => (
                        <SelectItem key={h} value={h}>
                          {h}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ))}
              <div className="grid grid-cols-[150px_1fr] items-center gap-2">
                <Label className="text-xs">Dates are written</Label>
                <Select value={mapping.dateOrder} onValueChange={(v) => setMapping((m) => ({ ...m!, dateOrder: v as ColumnMapping["dateOrder"] }))}>
                  <SelectTrigger className="h-8 w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="DMY">Day first (26/12/2026)</SelectItem>
                    <SelectItem value="MDY">Month first (12/26/2026)</SelectItem>
                    <SelectItem value="YMD">Year first (2026-12-26)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          ) : null}
          <p aria-live="polite" className="min-h-5 text-sm text-destructive">
            {error ?? ""}
          </p>
        </div>
        <DialogFooter>
          <Button onClick={submit} disabled={busy || !file || !accountId}>
            {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Read statement
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
