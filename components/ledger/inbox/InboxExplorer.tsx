"use client";

/**
 * The Inbox (docs/adminLedger.md section 9): everything waiting for a decision,
 * one row each, with the decision inline. Empty means the books are current.
 *
 *   Bills       a check failed, the reader failed, or it is still reading
 *   Lines       over the variance limit, no shipment found, or billed before
 *   Wallets     a vendor portal balance far from what the ledger works out
 *   Bank        statement lines nothing matched, one row per account
 */

import * as React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, CheckCircle2 } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { acknowledgeBalanceCheckAction } from "@/actions/ledger/vendors.action";
import { LEDGER_BASE_PATH } from "@/lib/ledger/config";
import type { InboxItem } from "@/lib/ledger/vendorBills/queries.server";
import { LINE_STATUS_LABELS } from "@/lib/ledger/vendorBills/rules";

import { istDate, rupeesExact } from "../format";
import { ledgerFetch } from "../ledgerFetch";
import { LineActions, useLedgerInvalidate } from "../bills/LineActions";

const GROUPS = [
  { kind: "bill", title: "Bills to look at", hint: "A check failed, the reader could not read it, or it is waiting to be posted." },
  { kind: "line", title: "Bill lines", hint: "Billed over the limit, an AWB we cannot find, or an AWB billed before." },
  { kind: "wallet", title: "Vendor wallets", hint: "The vendor's portal shows a different balance from the ledger." },
  { kind: "bank", title: "Bank lines", hint: "Statement lines nothing matched yet. Match them on the account's page." },
] as const;

function Row({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-14 flex-col gap-2 border-b px-3 py-2.5 last:border-b-0 sm:flex-row sm:items-center sm:justify-between">
      {children}
    </div>
  );
}

function WalletClear({ id }: { id: string }) {
  const invalidate = useLedgerInvalidate();
  const [note, setNote] = React.useState("");
  const [pending, start] = React.useTransition();
  return (
    <div className="flex items-center gap-1.5">
      <Input className="h-8 w-48" placeholder="What explains the gap" value={note} onChange={(e) => setNote(e.target.value)} />
      <Button
        size="sm"
        className="h-8"
        disabled={pending || note.trim().length < 3}
        onClick={() =>
          start(async () => {
            const r = await acknowledgeBalanceCheckAction(id, note);
            if (r.ok) {
              toast.success(r.message);
              invalidate();
            } else toast.error(r.message);
          })
        }
      >
        Clear
      </Button>
    </div>
  );
}

export function InboxExplorer({ skeleton = false }: { skeleton?: boolean }) {
  const query = useQuery({
    queryKey: ["ledger-inbox"],
    queryFn: ({ signal }) => ledgerFetch<InboxItem[]>("/api/ledger/inbox", signal),
    staleTime: 10_000,
    enabled: !skeleton,
  });
  const items = query.data;

  if (items && items.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 rounded-lg border py-16 text-center">
        <CheckCircle2 className="h-8 w-8 text-emerald-600" />
        <p className="text-sm font-medium">Nothing waiting. The books are current.</p>
        <p className="text-xs text-muted-foreground">New bills that need a decision will show up here.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {query.isError ? <p className="text-sm text-destructive">{(query.error as Error).message}</p> : null}
      {GROUPS.map((g) => {
        const list = items?.filter((i) => i.kind === g.kind) ?? null;
        if (list && list.length === 0) return null;
        return (
          <section key={g.kind}>
            <div className="mb-2 flex items-baseline gap-2">
              <h2 className="text-base font-semibold">{g.title}</h2>
              {list ? <Badge variant="secondary">{list.length}</Badge> : null}
            </div>
            <p className="mb-2 text-xs text-muted-foreground">{g.hint}</p>
            <div className="rounded-md border">
              {!list
                ? Array.from({ length: 3 }).map((_, i) => (
                    <Row key={i}>
                      <div className="space-y-1.5">
                        <Skeleton className="h-3.5 w-48" />
                        <Skeleton className="h-3 w-64" />
                      </div>
                      <Skeleton className="h-8 w-40" />
                    </Row>
                  ))
                : list.map((item) =>
                    item.kind === "bill" ? (
                      <Row key={`b:${item.id}`}>
                        <div className="min-w-0">
                          <p className="text-sm font-medium">
                            {item.vendorName} · {item.billNumber}
                          </p>
                          <p className="text-xs text-muted-foreground">{item.reason}</p>
                        </div>
                        <Button asChild size="sm" variant="outline" className="h-8 shrink-0">
                          <Link href={`${LEDGER_BASE_PATH}/bills/${item.id}`}>
                            Review <ArrowUpRight className="ml-1 h-3.5 w-3.5" />
                          </Link>
                        </Button>
                      </Row>
                    ) : item.kind === "line" ? (
                      <Row key={`l:${item.id}`}>
                        <div className="min-w-0">
                          <p className="flex flex-wrap items-center gap-2 text-sm">
                            <span className="font-mono font-medium">{item.awb}</span>
                            <Badge variant="outline" className="font-normal">
                              {LINE_STATUS_LABELS[item.status]}
                            </Badge>
                            {item.shipmentNumber ? <span className="font-mono text-xs text-muted-foreground">{item.shipmentNumber}</span> : null}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            <Link className="hover:underline" href={`${LEDGER_BASE_PATH}/bills/${item.billId}`}>
                              {item.vendorName} · {item.billNumber}
                            </Link>
                            {" · "}Billed {rupeesExact(item.taxable)}
                            {item.expectedCost != null ? `, expected ${rupeesExact(item.expectedCost)}` : ""}
                            {item.variance != null ? ` (${item.variance > 0 ? "+" : ""}${rupeesExact(item.variance)})` : ""}
                          </p>
                        </div>
                        <LineActions lineId={item.id} status={item.status} />
                      </Row>
                    ) : item.kind === "bank" ? (
                      <Row key={`k:${item.id}`}>
                        <div className="min-w-0">
                          <p className="text-sm font-medium">{item.accountName}</p>
                          <p className="text-xs text-muted-foreground">
                            {item.unmatched} line{item.unmatched === 1 ? "" : "s"} to match, oldest {istDate(item.since)}
                          </p>
                        </div>
                        <Button asChild size="sm" variant="outline" className="h-8 shrink-0">
                          <Link href={`${LEDGER_BASE_PATH}/bank/${item.id}?status=UNMATCHED`}>
                            Match <ArrowUpRight className="ml-1 h-3.5 w-3.5" />
                          </Link>
                        </Button>
                      </Row>
                    ) : (
                      <Row key={`w:${item.id}`}>
                        <div className="min-w-0">
                          <p className="text-sm font-medium">
                            <Link className="hover:underline" href={`${LEDGER_BASE_PATH}/vendors/${item.vendorId}`}>
                              {item.vendorName}
                            </Link>
                          </p>
                          <p className="text-xs text-muted-foreground">
                            Portal {rupeesExact(item.portal)}, ledger {rupeesExact(item.app)}, gap {rupeesExact(item.gap)} on {istDate(item.since)}
                          </p>
                        </div>
                        <WalletClear id={item.id} />
                      </Row>
                    ),
                  )}
            </div>
          </section>
        );
      })}
    </div>
  );
}
