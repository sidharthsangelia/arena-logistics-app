"use client";

/**
 * How each of the vendor's columns is read. Saved to the vendor, so this is
 * set once and the next file from them arrives already mapped.
 */

import * as React from "react";
import { AlertTriangle, Sparkles } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { SuggestPicker } from "@/components/invoices/manual/SuggestPicker";
import {
  CHARGE_LABELS,
  IMPORT_COLUMN_ROLES,
  IMPORT_FIELDS,
  IMPORT_FIELD_KEYS,
  IMPORT_ROLE_LABELS,
  suggestChargeLabel,
  type ImportCell,
  type ImportColumnConfig,
  type ImportColumnRole,
  type ImportField,
} from "@/lib/invoices/import/config";

const CHARGE_NAMES = CHARGE_LABELS.map((c) => c.label);

export function ImportColumnsPanel({
  columns,
  samples,
  filled,
  keyHeader,
  editable,
  onChange,
}: {
  columns: ImportColumnConfig[];
  /** First non-empty value per header. */
  samples: Record<string, ImportCell>;
  /** Headers with at least one non-empty, non-zero value. */
  filled: Set<string>;
  keyHeader: string;
  editable: boolean;
  onChange: (columns: ImportColumnConfig[]) => void;
}) {
  const [showEmpty, setShowEmpty] = React.useState(false);

  const visible = columns.filter((c) => showEmpty || filled.has(c.header) || c.role === "undecided");
  const hidden = columns.length - visible.length;
  const undecided = columns.filter((c) => c.role === "undecided" && filled.has(c.header)).length;
  const guessed = columns.filter((c) => c.guessed && filled.has(c.header)).length;

  function update(header: string, patch: Partial<ImportColumnConfig>) {
    onChange(
      columns.map((c) => (c.header === header ? { ...c, ...patch, guessed: false } : c)),
    );
  }

  function setRole(column: ImportColumnConfig, role: ImportColumnRole) {
    const patch: Partial<ImportColumnConfig> = { role };
    if (role === "charge" && !column.label) {
      patch.label = suggestChargeLabel(column.header) ?? column.header.slice(0, 40);
    }
    if (role === "detail" && !column.label) patch.label = column.header.slice(0, 40);
    if (role === "field" && !column.field) patch.field = "goods";
    update(column.header, patch);
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {undecided > 0 ? (
            <span className="font-medium text-destructive">
              {undecided} {undecided === 1 ? "column needs" : "columns need"} a decision.{" "}
            </span>
          ) : null}
          {guessed > 0
            ? `${guessed} ${guessed === 1 ? "was" : "were"} set from the column name; check ${guessed === 1 ? "it" : "them"}. `
            : null}
          Changes are saved for every future file from this vendor.
        </p>
        <div className="flex items-center gap-2">
          <Switch id="show-empty" checked={showEmpty} onCheckedChange={setShowEmpty} />
          <Label htmlFor="show-empty" className="text-sm font-normal">
            Show {hidden > 0 && !showEmpty ? `${hidden} ` : ""}empty columns
          </Label>
        </div>
      </div>

      <Card className="overflow-hidden py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-[26%]">Vendor column</TableHead>
              <TableHead className="w-[18%]">First value</TableHead>
              <TableHead className="w-[24%]">Use as</TableHead>
              <TableHead>Prints as</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.map((c) => {
              const isKey = c.header.toLowerCase() === keyHeader.toLowerCase();
              return (
                <TableRow
                  key={c.header}
                  className={c.role === "undecided" ? "bg-destructive/5" : undefined}
                >
                  <TableCell className="align-top">
                    <div className="font-medium break-words">{c.header}</div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {isKey ? <Badge variant="outline">Identifies the shipment</Badge> : null}
                      {c.role === "undecided" ? (
                        <Badge variant="destructive" className="gap-1">
                          <AlertTriangle className="h-3 w-3" />
                          Needs a decision
                        </Badge>
                      ) : c.guessed ? (
                        <Badge variant="secondary" className="gap-1">
                          <Sparkles className="h-3 w-3" />
                          Guessed
                        </Badge>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell className="align-top text-sm text-muted-foreground">
                    <span className="line-clamp-2 break-all">{sampleText(samples[c.header])}</span>
                  </TableCell>
                  <TableCell className="align-top">
                    <Select
                      value={c.role}
                      onValueChange={(v) => setRole(c, v as ImportColumnRole)}
                      disabled={!editable}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {IMPORT_COLUMN_ROLES.filter((r) => r !== "undecided" || c.role === "undecided").map(
                          (r) => (
                            <SelectItem key={r} value={r}>
                              {IMPORT_ROLE_LABELS[r]}
                            </SelectItem>
                          ),
                        )}
                      </SelectContent>
                    </Select>
                  </TableCell>
                  <TableCell className="align-top">
                    {c.role === "charge" ? (
                      <SuggestPicker
                        value={c.label ?? ""}
                        options={[...new Set([c.header.slice(0, 40), ...CHARGE_NAMES])]}
                        placeholder="Freight"
                        disabled={!editable}
                        onChange={(label) => update(c.header, { label: label.slice(0, 40) })}
                      />
                    ) : c.role === "detail" ? (
                      <Input
                        value={c.label ?? ""}
                        maxLength={40}
                        disabled={!editable}
                        onChange={(e) => update(c.header, { label: e.target.value })}
                        placeholder="Label on the invoice"
                      />
                    ) : c.role === "field" ? (
                      <Select
                        value={c.field}
                        onValueChange={(v) => update(c.header, { field: v as ImportField })}
                        disabled={!editable}
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue placeholder="Which detail" />
                        </SelectTrigger>
                        <SelectContent>
                          {IMPORT_FIELD_KEYS.map((f) => (
                            <SelectItem key={f} value={f}>
                              {IMPORT_FIELDS[f]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <p className="pt-2 text-sm text-muted-foreground">{roleNote(c.role)}</p>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}

function sampleText(v: ImportCell | undefined): string {
  if (v === null || v === undefined || v === "") return "Empty";
  return String(v);
}

function roleNote(role: ImportColumnRole): string {
  switch (role) {
    case "unbilled":
      return "Counted in the vendor check, not billed";
    case "derived":
      return "Not billed, so its parts are not billed twice";
    case "vendorTotal":
      return "Checked against the charge columns";
    case "undecided":
      return "Bill it, or mark it as money not billed";
    default:
      return "Not printed";
  }
}
