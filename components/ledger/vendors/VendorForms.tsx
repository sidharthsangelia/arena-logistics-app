"use client";

/**
 * The small forms on a vendor's page, each in a dialog: record a payment, add
 * money to a prepaid wallet, type the portal balance, and edit the vendor.
 * Every amount is typed once; dates default to today (IST).
 */

import * as React from "react";
import { Loader2 } from "lucide-react";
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
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  addBalanceCheckAction,
  addWalletTxnAction,
  recordVendorPaymentAction,
  updateVendorAction,
} from "@/actions/ledger/vendors.action";
import { istDayKey } from "@/lib/ledger/dates";
import type { VendorDetail } from "@/lib/ledger/vendors.server";
import { PAYMENT_METHOD_LABELS, READER_LABELS, type PaymentMethod } from "@/lib/ledger/vendorBills/rules";

import { useLedgerInvalidate } from "../bills/LineActions";

function Field({ label, htmlFor, children, hint }: { label: string; htmlFor: string; children: React.ReactNode; hint?: string }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function useSubmit(onDone: () => void) {
  const invalidate = useLedgerInvalidate();
  const [pending, start] = React.useTransition();
  const submit = (fn: () => Promise<{ ok: boolean; message: string }>) =>
    start(async () => {
      const r = await fn();
      if (r.ok) {
        toast.success(r.message);
        invalidate();
        onDone();
      } else toast.error(r.message);
    });
  return { pending, submit };
}

function MethodSelect({ value, onChange, id }: { value: PaymentMethod; onChange: (v: PaymentMethod) => void; id: string }) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as PaymentMethod)}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {(Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[]).map((m) => (
          <SelectItem key={m} value={m}>
            {PAYMENT_METHOD_LABELS[m]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function RecordPaymentDialog({ vendorId, tdsPercent, owed }: { vendorId: string; tdsPercent: number; owed: number }) {
  const [open, setOpen] = React.useState(false);
  const { pending, submit } = useSubmit(() => setOpen(false));
  const [amount, setAmount] = React.useState("");
  const [tds, setTds] = React.useState("0");
  const [paidAt, setPaidAt] = React.useState(istDayKey(new Date()));
  const [method, setMethod] = React.useState<PaymentMethod>("BANK_TRANSFER");
  const [reference, setReference] = React.useState("");

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm">Record payment</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Record a payment</DialogTitle>
          <DialogDescription>It settles this vendor&apos;s oldest unpaid bills first.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Amount paid" htmlFor="pay-amount" hint={owed > 0 ? `Owed now: ₹${owed.toLocaleString("en-IN")}` : undefined}>
            <Input
              id="pay-amount"
              inputMode="decimal"
              value={amount}
              onChange={(e) => {
                setAmount(e.target.value);
                const n = Number(e.target.value);
                if (tdsPercent > 0 && Number.isFinite(n)) setTds(((n * tdsPercent) / (100 - tdsPercent)).toFixed(2));
              }}
            />
          </Field>
          <Field label="TDS withheld" htmlFor="pay-tds" hint={tdsPercent > 0 ? `${tdsPercent}% for this vendor` : "0 until the CA confirms"}>
            <Input id="pay-tds" inputMode="decimal" value={tds} onChange={(e) => setTds(e.target.value)} />
          </Field>
          <Field label="Paid on" htmlFor="pay-date">
            <Input id="pay-date" type="date" value={paidAt} onChange={(e) => setPaidAt(e.target.value)} />
          </Field>
          <Field label="How" htmlFor="pay-method">
            <MethodSelect id="pay-method" value={method} onChange={setMethod} />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Reference" htmlFor="pay-ref" hint="UTR, cheque number or UPI reference">
              <Input id="pay-ref" value={reference} onChange={(e) => setReference(e.target.value)} />
            </Field>
          </div>
        </div>
        <DialogFooter>
          <Button
            disabled={pending || !(Number(amount) > 0)}
            onClick={() =>
              submit(() => recordVendorPaymentAction(vendorId, { amount, tdsWithheld: tds || 0, paidAt, method, reference }))
            }
          >
            {pending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Save payment
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const WALLET_TYPES = {
  RECHARGE: "Top-up we made",
  REFUND: "Money the vendor put back",
  ADJUSTMENT: "Correction (can be negative)",
  OPENING: "Opening balance",
} as const;
type WalletType = keyof typeof WALLET_TYPES;

export function WalletMoneyDialog({ vendorId, hasOpening }: { vendorId: string; hasOpening: boolean }) {
  const [open, setOpen] = React.useState(false);
  const { pending, submit } = useSubmit(() => setOpen(false));
  const [type, setType] = React.useState<WalletType>(hasOpening ? "RECHARGE" : "OPENING");
  const [amount, setAmount] = React.useState("");
  const [date, setDate] = React.useState(istDayKey(new Date()));
  const [method, setMethod] = React.useState<PaymentMethod>("BANK_TRANSFER");
  const [reference, setReference] = React.useState("");
  const [note, setNote] = React.useState("");

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm">{hasOpening ? "Add money" : "Set opening balance"}</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Wallet money</DialogTitle>
          <DialogDescription>
            Bookings on this vendor come off the wallet by themselves. Only type money going in, or a correction.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Field label="What" htmlFor="w-type">
              <Select value={type} onValueChange={(v) => setType(v as WalletType)}>
                <SelectTrigger id="w-type" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(WALLET_TYPES) as WalletType[])
                    .filter((t) => t !== "OPENING" || !hasOpening)
                    .map((t) => (
                      <SelectItem key={t} value={t}>
                        {WALLET_TYPES[t]}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
          <Field
            label="Amount"
            htmlFor="w-amount"
            hint={type === "OPENING" ? "The balance the portal showed on this date" : undefined}
          >
            <Input id="w-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
          <Field label="Date" htmlFor="w-date" hint={type === "OPENING" ? "Bookings from this date on draw the wallet" : undefined}>
            <Input id="w-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          {type === "RECHARGE" ? (
            <>
              <Field label="How" htmlFor="w-method">
                <MethodSelect id="w-method" value={method} onChange={setMethod} />
              </Field>
              <Field label="Reference" htmlFor="w-ref">
                <Input id="w-ref" value={reference} onChange={(e) => setReference(e.target.value)} />
              </Field>
            </>
          ) : null}
          <div className="sm:col-span-2">
            <Field label={type === "ADJUSTMENT" ? "What it corrects" : "Note"} htmlFor="w-note">
              <Input id="w-note" value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
          </div>
        </div>
        <DialogFooter>
          <Button
            disabled={pending || !Number(amount)}
            onClick={() =>
              submit(() =>
                addWalletTxnAction(vendorId, {
                  type,
                  amount,
                  date,
                  method: type === "RECHARGE" ? method : undefined,
                  reference,
                  note,
                }),
              )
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

export function PortalBalanceDialog({ vendorId }: { vendorId: string }) {
  const [open, setOpen] = React.useState(false);
  const { pending, submit } = useSubmit(() => setOpen(false));
  const [value, setValue] = React.useState("");
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          Check portal balance
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Portal balance</DialogTitle>
          <DialogDescription>
            Type the wallet balance the vendor&apos;s portal shows right now. A big gap goes to the Inbox. Weekly is enough.
          </DialogDescription>
        </DialogHeader>
        <Field label="Balance on the portal" htmlFor="portal-balance">
          <Input id="portal-balance" inputMode="decimal" autoFocus value={value} onChange={(e) => setValue(e.target.value)} />
        </Field>
        <DialogFooter>
          <Button
            disabled={pending || value.trim() === "" || !Number.isFinite(Number(value))}
            onClick={() => submit(() => addBalanceCheckAction(vendorId, Number(value)))}
          >
            {pending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function EditVendorDialog({ d }: { d: VendorDetail }) {
  const [open, setOpen] = React.useState(false);
  const { pending, submit } = useSubmit(() => setOpen(false));
  const v = d.vendor;
  const [form, setForm] = React.useState({
    legalName: v.legalName,
    tradeName: v.tradeName ?? "",
    gstin: v.gstin ?? "",
    pan: v.pan ?? "",
    stateCode: v.stateCode ?? "",
    paymentMode: d.paymentMode,
    paymentTermsDays: String(d.paymentTermsDays),
    tdsPercent: String(v.tdsPercent),
    reader: v.reader,
    lowBalanceThreshold: v.lowBalanceThreshold == null ? "" : String(v.lowBalanceThreshold),
    walletSince: v.walletSince ? istDayKey(new Date(v.walletSince)) : "",
    notes: v.notes ?? "",
    active: d.active,
  });
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          Edit vendor
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Vendor details</DialogTitle>
          <DialogDescription>Used on every bill from this vendor.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Legal name" htmlFor="v-legal">
            <Input id="v-legal" value={form.legalName} onChange={set("legalName")} />
          </Field>
          <Field label="Trade name" htmlFor="v-trade">
            <Input id="v-trade" value={form.tradeName} onChange={set("tradeName")} />
          </Field>
          <Field label="GSTIN" htmlFor="v-gstin">
            <Input id="v-gstin" value={form.gstin} onChange={set("gstin")} />
          </Field>
          <Field label="PAN" htmlFor="v-pan">
            <Input id="v-pan" value={form.pan} onChange={set("pan")} />
          </Field>
          <Field label="Pays by" htmlFor="v-mode">
            <Select value={form.paymentMode} onValueChange={(x) => setForm((f) => ({ ...f, paymentMode: x as "PREPAID" | "CREDIT" }))}>
              <SelectTrigger id="v-mode" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="CREDIT">Credit: bills, then we pay</SelectItem>
                <SelectItem value="PREPAID">Prepaid wallet</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field label="Payment terms (days)" htmlFor="v-terms">
            <Input id="v-terms" inputMode="numeric" value={form.paymentTermsDays} onChange={set("paymentTermsDays")} />
          </Field>
          <Field label="TDS %" htmlFor="v-tds" hint="Leave 0 until the CA confirms">
            <Input id="v-tds" inputMode="decimal" value={form.tdsPercent} onChange={set("tdsPercent")} />
          </Field>
          <Field label="Bills come as" htmlFor="v-reader">
            <Select value={form.reader} onValueChange={(x) => setForm((f) => ({ ...f, reader: x as typeof form.reader }))}>
              <SelectTrigger id="v-reader" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(READER_LABELS) as (keyof typeof READER_LABELS)[]).map((r) => (
                  <SelectItem key={r} value={r}>
                    {READER_LABELS[r]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          {form.paymentMode === "PREPAID" ? (
            <Field label="Warn below (₹)" htmlFor="v-low" hint="Listed in the Monday email">
              <Input id="v-low" inputMode="decimal" value={form.lowBalanceThreshold} onChange={set("lowBalanceThreshold")} />
            </Field>
          ) : null}
          <div className="sm:col-span-2">
            <Field label="Notes" htmlFor="v-notes">
              <Textarea id="v-notes" rows={2} value={form.notes} onChange={set("notes")} />
            </Field>
          </div>
          <div className="flex items-center gap-2 sm:col-span-2">
            <Switch id="v-active" checked={form.active} onCheckedChange={(x) => setForm((f) => ({ ...f, active: x }))} />
            <Label htmlFor="v-active">Active</Label>
          </div>
        </div>
        <DialogFooter>
          <Button disabled={pending} onClick={() => submit(() => updateVendorAction(d.id, form))}>
            {pending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
