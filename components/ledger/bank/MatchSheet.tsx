"use client";

/**
 * Deciding one bank line. In order of how often each is right:
 *
 *   1. One of the records with the same amount nearby (reference hits first)
 *   2. Record it as a payment or wallet top-up to a vendor, made from the line
 *   3. Give it a kind: cash paid in, COD remitted or paid out, bank charges,
 *      a transfer between our accounts, or something else with a note
 *   4. Not ledger money: ignore it with a reason
 *
 * Ticking Remember turns 2 or 3 into a rule for every later line whose
 * narration holds the same word.
 */

import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { decideBankLineAction } from "@/actions/ledger/bank.action";
import type { BankLineRow } from "@/lib/ledger/bank/bank.server";
import {
  CATEGORY_KINDS_IN,
  CATEGORY_KINDS_OUT,
  LINE_KIND_LABELS,
  suggestRuleText,
  type LineKind,
  type MatchCandidate,
} from "@/lib/ledger/bank/match";

import { istDate, rupeesExact } from "../format";
import { ledgerFetch } from "../ledgerFetch";
import { useVendors } from "../vendors/VendorsExplorer";
import { useBank } from "./BankOverview";
import { useBankInvalidate } from "./BankForms";

type Cand = MatchCandidate & { referenceHit: boolean; days: number };

export function MatchSheet({
  line,
  onClose,
}: {
  line: BankLineRow | null;
  onClose: () => void;
}) {
  return (
    <Sheet open={line != null} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
        {/* Keyed by line, so every line opens with fresh defaults. */}
        {line ? (
          <MatchBody key={line.id} line={line} onClose={onClose} />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function MatchBody({
  line,
  onClose,
}: {
  line: BankLineRow;
  onClose: () => void;
}) {
  const invalidate = useBankInvalidate();
  const vendors = useVendors().data?.vendors ?? [];
  const codCustomers = useBank().data?.positions.cod.byCustomer ?? [];
  const [pending, start] = React.useTransition();

  const isIn = line.amount >= 0;
  const [mode, setMode] = React.useState<"vendor" | "kind">(
    isIn ? "kind" : "vendor",
  );
  const [vendorKind, setVendorKind] = React.useState<
    "VENDOR_PAYMENT" | "VENDOR_RECHARGE"
  >("VENDOR_PAYMENT");
  const [vendorId, setVendorId] = React.useState("");
  const [kind, setKind] = React.useState<LineKind>(
    isIn ? "CASH_DEPOSIT" : "BANK_CHARGES",
  );
  const [partyId, setPartyId] = React.useState("");
  const [note, setNote] = React.useState("");
  const [remember, setRemember] = React.useState(false);
  const [contains, setContains] = React.useState(() =>
    suggestRuleText(line.description),
  );
  const [allAccounts, setAllAccounts] = React.useState(false);
  const lineId = line.id;

  const cands = useQuery({
    queryKey: ["ledger-bank-cands", lineId],
    queryFn: ({ signal }) =>
      ledgerFetch<Cand[]>(
        `/api/ledger/bank/lines/${lineId}/candidates`,
        signal,
      ),
    enabled: line.status === "UNMATCHED",
    staleTime: 10_000,
  });

  const decide = (decision: unknown, rememberIt: boolean) =>
    start(async () => {
      const r = await decideBankLineAction(
        line.id,
        decision,
        rememberIt ? { contains, allAccounts } : null,
      );
      if (r.ok) {
        toast.success(r.message);
        invalidate();
        onClose();
      } else toast.error(r.message);
    });

  const categories = isIn ? CATEGORY_KINDS_IN : CATEGORY_KINDS_OUT;
  const needsVendorParty = kind === "COD_REMITTANCE";
  const needsOrgParty = kind === "COD_PAYOUT";

  return (
    <>
      <SheetHeader>
        <SheetTitle
          className={
            isIn
              ? "tabular-nums"
              : "tabular-nums text-red-700 dark:text-red-400"
          }
        >
          {isIn ? "+" : "-"}
          {rupeesExact(Math.abs(line.amount))}
        </SheetTitle>
        <SheetDescription>
          {istDate(line.date)} · {line.description}
          {line.reference ? ` · ${line.reference}` : ""}
        </SheetDescription>
      </SheetHeader>

      <div className="space-y-5 px-4 pb-6">
        {line.status !== "UNMATCHED" ? (
          <div className="space-y-2 rounded-md border p-3 text-sm">
            <p>
              {line.status === "IGNORED"
                ? "Ignored"
                : LINE_KIND_LABELS[line.kind ?? "OTHER"]}
              {line.note ? `: ${line.note}` : ""}
            </p>
            <p className="text-xs text-muted-foreground">
              By {line.matchedByName ?? "the ledger"}
            </p>
            <Button
              size="sm"
              variant="outline"
              disabled={pending}
              onClick={() => decide({ reset: true }, false)}
            >
              Undo and match again
            </Button>
          </div>
        ) : (
          <>
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Same amount, nearby
              </p>
              <div className="space-y-1.5">
                {cands.isLoading ? (
                  Array.from({ length: 2 }).map((_, i) => (
                    <Skeleton key={i} className="h-12 w-full" />
                  ))
                ) : (cands.data ?? []).length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No record with this amount within 10 days.
                  </p>
                ) : (
                  cands.data!.map((c) => (
                    <button
                      key={`${c.kind}:${c.id}`}
                      type="button"
                      disabled={pending}
                      onClick={() =>
                        decide({ kind: c.kind, matchId: c.id }, false)
                      }
                      className="flex w-full items-center justify-between gap-3 rounded-md border px-3 py-2 text-left hover:bg-muted/50"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-sm">
                          {c.label}
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {LINE_KIND_LABELS[c.kind]} · {istDate(c.day)}
                        </span>
                      </span>
                      {c.referenceHit ? (
                        <Badge
                          variant="outline"
                          className="shrink-0 font-normal"
                        >
                          Reference matches
                        </Badge>
                      ) : (
                        <Check className="h-4 w-4 shrink-0 text-muted-foreground" />
                      )}
                    </button>
                  ))
                )}
              </div>
            </div>

            <Separator />

            {!isIn ? (
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant={mode === "vendor" ? "default" : "outline"}
                  onClick={() => setMode("vendor")}
                >
                  Paid a vendor
                </Button>
                <Button
                  size="sm"
                  variant={mode === "kind" ? "default" : "outline"}
                  onClick={() => setMode("kind")}
                >
                  Something else
                </Button>
              </div>
            ) : null}

            {!isIn && mode === "vendor" ? (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  <Select
                    value={vendorKind}
                    onValueChange={(v) => setVendorKind(v as typeof vendorKind)}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="VENDOR_PAYMENT">
                        Payment of bills
                      </SelectItem>
                      <SelectItem value="VENDOR_RECHARGE">
                        Wallet top-up
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  <Select value={vendorId} onValueChange={setVendorId}>
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Which vendor" />
                    </SelectTrigger>
                    <SelectContent>
                      {vendors.map((v) => (
                        <SelectItem key={v.id} value={v.id}>
                          {v.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <p className="text-xs text-muted-foreground">
                  Records the{" "}
                  {vendorKind === "VENDOR_PAYMENT" ? "payment" : "top-up"} on
                  the vendor from this line. TDS, if any, can be added on the
                  vendor page.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                <Select
                  value={kind}
                  onValueChange={(v) => {
                    setKind(v as LineKind);
                    setPartyId("");
                  }}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {categories.map((k) => (
                      <SelectItem key={k} value={k}>
                        {LINE_KIND_LABELS[k]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {needsVendorParty ? (
                  <Select value={partyId} onValueChange={setPartyId}>
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Which courier remitted it" />
                    </SelectTrigger>
                    <SelectContent>
                      {vendors.map((v) => (
                        <SelectItem key={v.id} value={v.id}>
                          {v.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : null}
                {needsOrgParty ? (
                  <Select value={partyId} onValueChange={setPartyId}>
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Which customer was paid" />
                    </SelectTrigger>
                    <SelectContent>
                      {codCustomers.map((c) => (
                        <SelectItem key={c.orgId} value={c.orgId}>
                          {c.name} (to pay {rupeesExact(c.owed)})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : null}
                <Input
                  placeholder={
                    kind === "OTHER"
                      ? "What this money is (required)"
                      : "Note (optional)"
                  }
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </div>
            )}

            <div className="space-y-2 rounded-md border p-3">
              <div className="flex items-center gap-2">
                <Checkbox
                  id="remember"
                  checked={remember}
                  onCheckedChange={(v) => setRemember(v === true)}
                />
                <Label htmlFor="remember" className="text-sm font-normal">
                  Remember: treat every {isIn ? "money in" : "money out"} line
                  containing
                </Label>
              </div>
              {remember ? (
                <>
                  <Input
                    className="font-mono"
                    value={contains}
                    onChange={(e) => setContains(e.target.value)}
                  />
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="all-acc"
                      checked={allAccounts}
                      onCheckedChange={(v) => setAllAccounts(v === true)}
                    />
                    <Label htmlFor="all-acc" className="text-xs font-normal">
                      On every bank account, not just this one
                    </Label>
                  </div>
                </>
              ) : null}
            </div>

            <div className="flex flex-wrap gap-2">
              <Button
                disabled={
                  pending ||
                  (!isIn && mode === "vendor"
                    ? !vendorId
                    : (needsVendorParty || needsOrgParty) && !partyId) ||
                  (kind === "OTHER" &&
                    mode === "kind" &&
                    note.trim().length < 3)
                }
                onClick={() =>
                  decide(
                    !isIn && mode === "vendor"
                      ? { create: vendorKind, vendorId }
                      : {
                          kind,
                          partyId: partyId || null,
                          note: note.trim() || null,
                        },
                    remember,
                  )
                }
              >
                {pending ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : null}
                Save
              </Button>
              <Button
                variant="ghost"
                disabled={pending || note.trim().length < 3}
                onClick={() => decide({ ignore: true, note }, false)}
                title="Type a reason in the note first"
              >
                Not ledger money
              </Button>
            </div>
          </>
        )}
      </div>
    </>
  );
}
