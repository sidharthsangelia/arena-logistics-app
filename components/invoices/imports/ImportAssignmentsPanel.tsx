"use client";

/**
 * Who each block of rows is billed to, and the markup on each charge for that
 * customer. Rows are the numbers Excel shows on the left of the sheet.
 */

import * as React from "react";
import { AlertTriangle, Copy, Plus, Trash2, Users } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { BillingPartyPicker } from "@/components/invoices/manual/BillingPartyPicker";
import {
  MARGIN_WARN_FLAT,
  MARGIN_WARN_PERCENT,
  type ImportAssignment,
  type ImportColumnConfig,
  type ImportPartyInfo,
  type MarginKind,
  type MarginRule,
} from "@/lib/invoices/import/config";
import type { DerivedBatch } from "@/lib/invoices/import/derive";
import type { BillingPartyOption } from "@/lib/invoices/manual/config";

import { rupees } from "./format";

export function ImportAssignmentsPanel({
  assignments,
  derived,
  chargeColumns,
  parties,
  defaultMargins,
  editable,
  onChange,
  onParty,
  onExclude,
}: {
  assignments: ImportAssignment[];
  derived: DerivedBatch;
  /** Charge columns with a value somewhere in the file, in file order. */
  chargeColumns: ImportColumnConfig[];
  parties: Record<string, ImportPartyInfo>;
  defaultMargins: MarginRule[];
  editable: boolean;
  onChange: (assignments: ImportAssignment[]) => void;
  onParty: (party: ImportPartyInfo) => void;
  onExclude: (rows: number[]) => void;
}) {
  const sheetRows = derived.rows.map((r) => r.sheetRow);
  const minRow = sheetRows[0] ?? 2;
  const maxRow = sheetRows.at(-1) ?? 2;

  const gaps = React.useMemo(() => {
    const out: Array<[number, number]> = [];
    let start: number | null = null;
    let prev: number | null = null;
    for (const r of derived.rows) {
      const loose = !r.excluded && !r.assignmentId;
      if (loose && start === null) start = r.sheetRow;
      if (!loose && start !== null) {
        out.push([start, prev!]);
        start = null;
      }
      prev = r.sheetRow;
    }
    if (start !== null) out.push([start, prev!]);
    return out;
  }, [derived.rows]);

  function add(whole = false) {
    const lastEnd = assignments.reduce((m, a) => Math.max(m, a.toRow), minRow - 1);
    const from = whole ? minRow : gaps[0]?.[0] ?? Math.min(lastEnd + 1, maxRow);
    const margins = assignments.at(-1)?.margins ?? defaultMargins;
    onChange([
      ...assignments,
      {
        id: crypto.randomUUID().slice(0, 12),
        fromRow: from,
        toRow: whole ? maxRow : gaps[0]?.[1] ?? maxRow,
        billingPartyId: "",
        partyName: "",
        margins,
      },
    ]);
  }

  function patch(id: string, p: Partial<ImportAssignment>) {
    onChange(assignments.map((a) => (a.id === id ? { ...a, ...p } : a)));
  }

  return (
    <div className="space-y-4">
      {assignments.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-start gap-3 pt-6 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-muted-foreground">
              Nobody is billed yet. Bill the whole file to one customer, or split it
              into row ranges for several.
            </p>
            <div className="flex gap-2">
              <Button onClick={() => add(true)} disabled={!editable}>
                <Users className="mr-2 h-4 w-4" />
                Whole file to one customer
              </Button>
              <Button variant="outline" onClick={() => add(false)} disabled={!editable}>
                <Plus className="mr-2 h-4 w-4" />
                Add a row range
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {assignments.map((a, index) => {
        const rows = derived.rows.filter((r) => r.assignmentId === a.id && !r.excluded);
        const value: BillingPartyOption | null = a.billingPartyId
          ? {
              id: a.billingPartyId,
              kind: "BUSINESS",
              legalName: parties[a.billingPartyId]?.legalName ?? a.partyName,
              tradeName: null,
              gstin: parties[a.billingPartyId]?.gstin ?? null,
              city: null,
              state: null,
              stateCode: parties[a.billingPartyId]?.stateCode ?? null,
              email: null,
              orgId: null,
              orgName: null,
            }
          : null;
        return (
          <Card key={a.id}>
            <CardHeader className="pb-0">
              <div className="flex flex-wrap items-end gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor={`from-${a.id}`}>From row</Label>
                  <Input
                    id={`from-${a.id}`}
                    type="number"
                    inputMode="numeric"
                    className="w-24 tabular-nums"
                    value={a.fromRow}
                    min={minRow}
                    max={maxRow}
                    disabled={!editable}
                    onChange={(e) => patch(a.id, { fromRow: Math.max(1, Math.trunc(+e.target.value || 1)) })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={`to-${a.id}`}>To row</Label>
                  <Input
                    id={`to-${a.id}`}
                    type="number"
                    inputMode="numeric"
                    className="w-24 tabular-nums"
                    value={a.toRow}
                    min={minRow}
                    max={maxRow}
                    disabled={!editable}
                    onChange={(e) => patch(a.id, { toRow: Math.max(1, Math.trunc(+e.target.value || 1)) })}
                  />
                </div>
                <div className="min-w-[240px] flex-1 space-y-1.5">
                  <Label>Bill to</Label>
                  <BillingPartyPicker
                    value={value}
                    disabled={!editable}
                    onChange={(p) => {
                      onParty({
                        id: p.id,
                        legalName: p.legalName,
                        gstin: p.gstin,
                        stateCode: p.stateCode,
                        deleted: false,
                      });
                      patch(a.id, { billingPartyId: p.id, partyName: p.legalName });
                    }}
                  />
                </div>
                <div className="text-sm text-muted-foreground sm:ml-auto sm:text-right">
                  <div className="tabular-nums">
                    {rows.length} {rows.length === 1 ? "shipment" : "shipments"}
                  </div>
                  <div className="tabular-nums">
                    {rupees(rows.reduce((s, r) => s + r.taxable, 0))} before GST
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Remove this range"
                  disabled={!editable}
                  onClick={() => onChange(assignments.filter((x) => x.id !== a.id))}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            </CardHeader>
            <CardContent className="pt-4">
              <MarginEditor
                rules={a.margins}
                columns={chargeColumns}
                editable={editable}
                onChange={(margins) => patch(a.id, { margins })}
              />
              {assignments.length > 1 && index === 0 ? (
                <Button
                  variant="link"
                  className="mt-2 h-auto px-0"
                  disabled={!editable}
                  onClick={() => onChange(assignments.map((x) => ({ ...x, margins: a.margins })))}
                >
                  <Copy className="mr-1.5 h-3.5 w-3.5" />
                  Use this markup for every range
                </Button>
              ) : null}
            </CardContent>
          </Card>
        );
      })}

      {assignments.length > 0 ? (
        <Button variant="outline" onClick={() => add(false)} disabled={!editable}>
          <Plus className="mr-2 h-4 w-4" />
          Add another row range
        </Button>
      ) : null}

      {gaps.length > 0 && assignments.length > 0 ? (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Rows with no customer</AlertTitle>
          <AlertDescription>
            <p>
              {gaps.map(([s, e]) => (s === e ? `Row ${s}` : `Rows ${s} to ${e}`)).join(", ")}. Add a
              range for them, or leave them out of this run. Left out rows get no
              number and can be imported later.
            </p>
            <Button
              size="sm"
              variant="outline"
              className="mt-2"
              disabled={!editable}
              onClick={() =>
                onExclude(derived.rows.filter((r) => !r.excluded && !r.assignmentId).map((r) => r.sheetRow))
              }
            >
              Leave these rows out
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}

function MarginEditor({
  rules,
  columns,
  editable,
  onChange,
}: {
  rules: MarginRule[];
  columns: ImportColumnConfig[];
  editable: boolean;
  onChange: (rules: MarginRule[]) => void;
}) {
  const byHeader = new Map(rules.map((r) => [r.header, r]));

  function set(header: string, kind: MarginKind, value: number) {
    const next = rules.filter((r) => r.header !== header);
    if (value > 0) next.push({ header, kind, value });
    onChange(next);
  }

  if (columns.length === 0) {
    return <p className="text-sm text-muted-foreground">No charge columns are billed yet.</p>;
  }

  return (
    <div>
      <p className="mb-2 text-sm font-medium">Markup on each charge</p>
      <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
        {columns.map((c) => {
          const rule = byHeader.get(c.header);
          const kind = rule?.kind ?? "FLAT";
          const value = rule?.value ?? 0;
          const high =
            (kind === "PERCENT" && value > MARGIN_WARN_PERCENT) ||
            (kind === "FLAT" && value > MARGIN_WARN_FLAT);
          return (
            <div key={c.header} className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm">{c.label}</div>
                {c.label !== c.header ? (
                  <div className="truncate text-xs text-muted-foreground">{c.header}</div>
                ) : null}
              </div>
              <Select
                value={kind}
                disabled={!editable}
                onValueChange={(k) => set(c.header, k as MarginKind, value)}
              >
                <SelectTrigger className="w-16" aria-label={`Markup type for ${c.label}`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="FLAT">₹</SelectItem>
                  <SelectItem value="PERCENT">%</SelectItem>
                </SelectContent>
              </Select>
              <Input
                type="number"
                inputMode="decimal"
                min={0}
                step="0.01"
                aria-label={`Markup for ${c.label}`}
                className={`w-24 tabular-nums ${high ? "border-amber-500" : ""}`}
                value={value === 0 ? "" : value}
                placeholder="0"
                disabled={!editable}
                onChange={(e) => set(c.header, kind, Math.max(0, Number(e.target.value) || 0))}
                title={high ? "That is a large markup. Check it before issuing." : undefined}
              />
            </div>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        ₹ adds that amount to the charge on every shipment where the charge is not zero. %
        adds that share of the vendor&apos;s amount.
      </p>
    </div>
  );
}
