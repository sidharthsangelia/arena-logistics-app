"use client";

/**
 * The Shipments tab: every sale in a date range with its gross margin. Filter
 * by business line, customer type, vendor and state; search by ARN, AWB,
 * customer or destination; or group by one of the four margin slices.
 *
 * react-query with a 15s staleTime and kept previous data, as on the invoice
 * pages, so going back to a filter is instant and paging never flashes empty.
 * The filters render at once; only the figures and rows wait. Filters live in
 * the URL so a link from the overview ("loss-making") opens already filtered.
 */

import * as React from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ColumnDef, SortingState } from "@tanstack/react-table";
import { Search, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DataTable } from "@/components/data-table/DataTable";
import { DataTableColumnHeader } from "@/components/data-table/DataTableColumnHeader";
import { useDebounce } from "@/hooks/useDebounce";
import {
  BUSINESS_LINES,
  BUSINESS_LINE_LABELS,
  CUSTOMER_KINDS,
  CUSTOMER_KIND_LABELS,
  LEDGER_PAGE_SIZE,
  MARGIN_SLICES,
  MARGIN_SLICE_LABELS,
  PNL_STATES,
  PNL_STATE_LABELS,
  type MarginSlice,
} from "@/lib/ledger/config";
import type { PnlRow } from "@/lib/ledger/pnl";
import {
  SALES_SORTS,
  rangePresets,
  salesParamsToSearch,
  type SalesPage,
  type SalesParams,
  type SalesSort,
} from "@/lib/ledger/sales";

import { KpiCard } from "../KpiCard";
import { istDate, pct, rupees, rupeesExact } from "../format";
import { ledgerFetch } from "../ledgerFetch";
import { GroupTable } from "./GroupTable";
import { PnlSheet } from "./PnlSheet";
import { PnlStateBadge } from "./PnlStateBadge";

const QUERY_KEY = "ledger-sales";

function buildColumns(onOpen: (r: PnlRow) => void): ColumnDef<PnlRow>[] {
  return [
  {
    id: "date",
    accessorKey: "date",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Date" />,
    cell: ({ row }) => <span className="whitespace-nowrap text-sm">{istDate(row.original.date)}</span>,
  },
  {
    id: "reference",
    header: "Sale",
    enableSorting: false,
    cell: ({ row }) => (
      <div className="min-w-0">
        <button
          type="button"
          onClick={() => onOpen(row.original)}
          className="font-mono text-xs font-medium underline-offset-2 hover:underline"
        >
          {row.original.reference}
        </button>
        <p className="truncate text-xs text-muted-foreground">
          {BUSINESS_LINE_LABELS[row.original.businessLine]}
          {row.original.revenueFirstMile ? " + pickup" : ""}
        </p>
      </div>
    ),
  },
  {
    id: "customer",
    header: "Customer",
    enableSorting: false,
    cell: ({ row }) => (
      <div className="max-w-[200px] min-w-0">
        <p className="truncate text-sm">{row.original.customerName}</p>
        <p className="truncate text-xs text-muted-foreground">{row.original.destinationName}</p>
      </div>
    ),
  },
  {
    id: "vendor",
    header: "Vendor",
    enableSorting: false,
    cell: ({ row }) => <span className="whitespace-nowrap text-sm">{row.original.vendorName}</span>,
  },
  {
    id: "revenue",
    accessorKey: "revenue",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Revenue" className="justify-end" />,
    cell: ({ row }) => <div className="text-right text-sm tabular-nums">{rupeesExact(row.original.revenue)}</div>,
  },
  {
    id: "cost",
    header: () => <div className="text-right text-xs">Cost</div>,
    enableSorting: false,
    cell: ({ row }) => (
      <div className="text-right text-sm tabular-nums text-muted-foreground">
        {row.original.cost == null ? "Not known" : rupeesExact(row.original.cost)}
      </div>
    ),
  },
  {
    id: "margin",
    accessorKey: "margin",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Margin" className="justify-end" />,
    cell: ({ row }) => (
      <div
        className={
          row.original.isLoss
            ? "text-right text-sm font-medium tabular-nums text-red-700 dark:text-red-400"
            : "text-right text-sm font-medium tabular-nums"
        }
      >
        {row.original.margin == null ? "Not known" : rupeesExact(row.original.margin)}
      </div>
    ),
  },
  {
    id: "marginPct",
    accessorKey: "marginPct",
    header: ({ column }) => <DataTableColumnHeader column={column} title="%" className="justify-end" />,
    cell: ({ row }) => <div className="text-right text-sm tabular-nums">{pct(row.original.marginPct)}</div>,
  },
  {
    id: "state",
    header: "State",
    enableSorting: false,
    cell: ({ row }) => <PnlStateBadge state={row.original.state} isLoss={row.original.isLoss} />,
  },
  ];
}

const TOTAL_LABELS = ["Revenue (ex GST)", "Vendor cost (ex GST)", "Gross margin", "Margin %"] as const;

export function SalesExplorer({ initial }: { initial: SalesParams }) {
  const [params, setParams] = React.useState<SalesParams>(initial);
  const [search, setSearch] = React.useState(initial.q);
  const debounced = useDebounce(search, 300);
  const [open, setOpen] = React.useState<PnlRow | null>(null);
  const presets = React.useMemo(() => rangePresets(), []);
  const columns = React.useMemo(() => buildColumns(setOpen), []);

  // The search box is debounced into the request; every other filter applies
  // at once. Typing resets the page in the change handler below.
  const effective = React.useMemo(() => ({ ...params, q: debounced.trim() }), [params, debounced]);

  // Keep the URL in step, without a navigation, so the view can be shared.
  React.useEffect(() => {
    const qs = salesParamsToSearch(effective).toString();
    window.history.replaceState(null, "", qs ? `?${qs}` : window.location.pathname);
  }, [effective]);

  const query = useQuery({
    queryKey: [QUERY_KEY, effective],
    queryFn: ({ signal }) => ledgerFetch<SalesPage>(`/api/ledger/sales?${salesParamsToSearch(effective)}`, signal),
    staleTime: 15_000,
    placeholderData: keepPreviousData,
  });
  const data = query.data;
  const t = data?.totals;
  const loading = !data;

  const set = (patch: Partial<SalesParams>) => setParams((p) => ({ ...p, page: 1, ...patch }));
  const presetKey = presets.find((p) => p.from === params.from && p.to === params.to)?.key ?? "custom";
  const sorting: SortingState = [{ id: params.sort, desc: params.dir === "desc" }];
  const filtered =
    params.line !== "ALL" || params.customerKind !== "ALL" || params.state !== "ALL" || params.vendor !== "ALL" || search;

  return (
    <div className="space-y-5">
      {/* Filters: static, never wait on data. */}
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={presetKey}
            onValueChange={(v) => {
              const p = presets.find((x) => x.key === v);
              if (p) set({ from: p.from, to: p.to });
            }}
          >
            <SelectTrigger className="w-[170px]" aria-label="Date range">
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
          <Input
            type="date"
            aria-label="From"
            className="w-[150px]"
            value={params.from}
            max={params.to}
            onChange={(e) => e.target.value && set({ from: e.target.value })}
          />
          <Input
            type="date"
            aria-label="To"
            className="w-[150px]"
            value={params.to}
            min={params.from}
            onChange={(e) => e.target.value && set({ to: e.target.value })}
          />
          <Select value={params.group ?? "none"} onValueChange={(v) => set({ group: v === "none" ? null : (v as MarginSlice) })}>
            <SelectTrigger className="w-[190px]" aria-label="Group by">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">Each sale</SelectItem>
              {MARGIN_SLICES.map((s) => (
                <SelectItem key={s} value={s}>
                  Group by {MARGIN_SLICE_LABELS[s].toLowerCase()}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="ARN, AWB, customer, country"
              className="pl-8"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setParams((p) => (p.page === 1 ? p : { ...p, page: 1 }));
              }}
            />
          </div>
          <Select value={params.line} onValueChange={(v) => set({ line: v as SalesParams["line"] })}>
            <SelectTrigger className="w-[190px]" aria-label="Business line">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All business lines</SelectItem>
              {BUSINESS_LINES.map((l) => (
                <SelectItem key={l} value={l}>
                  {BUSINESS_LINE_LABELS[l]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={params.customerKind} onValueChange={(v) => set({ customerKind: v as SalesParams["customerKind"] })}>
            <SelectTrigger className="w-[180px]" aria-label="Customer type">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All customers</SelectItem>
              {CUSTOMER_KINDS.map((k) => (
                <SelectItem key={k} value={k}>
                  {CUSTOMER_KIND_LABELS[k]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={params.vendor} onValueChange={(v) => set({ vendor: v })}>
            <SelectTrigger className="w-[160px]" aria-label="Vendor">
              <SelectValue placeholder="All vendors" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All vendors</SelectItem>
              {(data?.vendors ?? []).map((v) => (
                <SelectItem key={v.key} value={v.key}>
                  {v.label}
                </SelectItem>
              ))}
              {params.vendor !== "ALL" && !data?.vendors.some((v) => v.key === params.vendor) ? (
                <SelectItem value={params.vendor}>{params.vendor}</SelectItem>
              ) : null}
            </SelectContent>
          </Select>
          <Select value={params.state} onValueChange={(v) => set({ state: v as SalesParams["state"] })}>
            <SelectTrigger className="w-[170px]" aria-label="State">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">Any state</SelectItem>
              <SelectItem value="LOSS">Loss-making</SelectItem>
              {PNL_STATES.map((s) => (
                <SelectItem key={s} value={s}>
                  {PNL_STATE_LABELS[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {filtered ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setSearch("");
                set({ line: "ALL", customerKind: "ALL", state: "ALL", vendor: "ALL", q: "" });
              }}
            >
              <X className="mr-1 h-4 w-4" />
              Clear
            </Button>
          ) : null}
        </div>
      </div>

      {/* Totals for whatever is filtered. */}
      <div className="space-y-2">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <KpiCard label={TOTAL_LABELS[0]} loading={loading} value={rupees(t?.revenue)} note={`${t?.count ?? 0} sales, ${t?.cancelled ?? 0} cancelled`} />
          <KpiCard label={TOTAL_LABELS[1]} loading={loading} value={rupees(t?.cost)} note={`${Math.round(t?.estimatedSharePct ?? 0)}% still estimated`} />
          <KpiCard label={TOTAL_LABELS[2]} loading={loading} value={rupees(t?.margin)} tone={(t?.margin ?? 0) < 0 ? "bad" : "default"} note={`${t?.lossCount ?? 0} loss-making`} />
          <KpiCard
            label={TOTAL_LABELS[3]}
            loading={loading}
            value={pct(t?.marginPct)}
            note={t && t.revenueNoCost > 0 ? `${rupees(t.revenueNoCost)} with no cost left out` : "Every sale has a cost"}
          />
        </div>
        {query.isError ? <p className="text-sm text-destructive">{(query.error as Error).message}</p> : null}
      </div>

      {params.group ? (
        <GroupTable slice={params.group} groups={data?.groups ?? null} />
      ) : (
        <DataTable
          columns={columns}
          data={data?.rows ?? []}
          page={params.page}
          pageSize={params.pageSize}
          totalRows={data?.totalRows ?? 0}
          pageCount={data?.pageCount ?? 1}
          onPageChange={(page) => setParams((p) => ({ ...p, page }))}
          onPageSizeChange={(pageSize) => set({ pageSize })}
          sorting={sorting}
          onSortingChange={(s) => {
            const first = s[0];
            const id = (SALES_SORTS as readonly string[]).includes(first?.id ?? "") ? (first!.id as SalesSort) : "date";
            set({ sort: id, dir: first?.desc === false ? "asc" : "desc" });
          }}
          isFirstLoad={loading}
          isLoading={query.isFetching && !loading}
          skeletonRows={Math.min(params.pageSize, LEDGER_PAGE_SIZE)}
          getRowId={(r) => `${r.kind}:${r.id}`}
          emptyState={<p className="py-10 text-center text-sm text-muted-foreground">No sales match these filters.</p>}
        />
      )}

      <PnlSheet row={open} onOpenChange={(o) => !o && setOpen(null)} />
    </div>
  );
}
