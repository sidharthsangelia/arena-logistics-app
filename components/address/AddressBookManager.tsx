"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Plus,
  MoreHorizontal,
  Pencil,
  Star,
  Trash2,
  MapPin,
  Loader2,
  Search,
  Send,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
import { cn } from "@/lib/utils";

import type { AddressKind } from "@/generated/prisma";
import type { AddressSummary, Party } from "@/types/booking";
import { listAddresses, deleteAddress, setDefaultAddress } from "@/actions/book/addresses";
import { useStartBooking } from "@/components/booking/useStartBooking";
import { AddressFormSheet } from "./AddressFormSheet";
import { Skeleton } from "@/components/ui/skeleton";

const KIND_LABEL: Record<AddressKind, string> = {
  PICKUP: "Pickup",
  DELIVERY: "Delivery",
  BILLING: "Billing",
  OTHER: "Other",
};

// Section order when showing everything, and the tab order.
const KIND_ORDER: AddressKind[] = ["PICKUP", "DELIVERY", "BILLING", "OTHER"];

const KIND_BLURB: Record<AddressKind, string> = {
  PICKUP: "Where we collect parcels from",
  DELIVERY: "Where parcels are sent to",
  BILLING: "Where invoices are addressed",
  OTHER: "Warehouses, offices and anything else",
};

const FILTERS: { value: AddressKind | "ALL"; label: string }[] = [
  { value: "ALL", label: "All" },
  ...KIND_ORDER.map((k) => ({ value: k, label: KIND_LABEL[k] })),
];

function addressLines(a: AddressSummary): string {
  return [a.line1, a.line2, a.city, [a.state, a.postalCode].filter(Boolean).join(" ")]
    .filter(Boolean)
    .join(", ");
}

interface Props {
  party: Party;
}

export function AddressBookManager({ party: partyProp }: Props) {
  const [addresses, setAddresses] = useState<AddressSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<AddressKind | "ALL">("ALL");
  const [query, setQuery] = useState("");

  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<AddressSummary | null>(null);
  const [toDelete, setToDelete] = useState<AddressSummary | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  // Ship to this address (docs/uiUxReview.md 7.11): a new booking with this
  // entry as the receiver. Pickup and billing entries are not receivers.
  const booking = useStartBooking();
  const shipFor = (a: AddressSummary) =>
    a.kind === "PICKUP" || a.kind === "BILLING"
      ? undefined
      : () => booking.start({ kind: "address", addressId: a.id }, a.id);

  /**
   * The caller builds `party` inline, so the prop is a new object on every
   * render even when it describes the same party. That unstable identity is
   * what forced the suppression: an honest `[party]` dependency would refetch
   * the address book on every parent render, and `[partyKey]` alone lies about
   * what the callback reads.
   *
   * Rebuilding it here from the fields it is made of fixes the cause rather
   * than the symptom — the memo depends on exactly what it reads, the result is
   * referentially stable while the party is unchanged, and `load` can then
   * declare a complete dependency list with nothing suppressed.
   */
  const partyKey =
    partyProp.partyType === "ORG" ? partyProp.orgId : partyProp.clientId;

  const party = useMemo<Party>(
    () =>
      partyProp.partyType === "ORG"
        ? { partyType: "ORG", orgId: partyKey }
        : { partyType: "CLIENT", clientId: partyKey },
    [partyProp.partyType, partyKey],
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await listAddresses(party);
      if (res.ok) setAddresses(res.data);
    } finally {
      setLoading(false);
    }
  }, [party]);

  useEffect(() => {
    load();
  }, [load]);

  // Group into the sections we render. Each kind's addresses arrive primary-first
  // from the server, so the section's primary is naturally pinned to the top.
  const sections = useMemo(() => {
    const kinds = filter === "ALL" ? KIND_ORDER : [filter as AddressKind];
    // Search matches any visible part: label, contact, address, postal code.
    const q = query.trim().toLowerCase();
    const matches = (a: AddressSummary) =>
      !q || [a.label, a.contactName, addressLines(a), a.country].some((v) => v?.toLowerCase().includes(q));
    return kinds
      .map((k) => ({ kind: k, items: addresses.filter((a) => a.kind === k && matches(a)) }))
      .filter((s) => s.items.length > 0);
  }, [addresses, filter, query]);

  const totalVisible = useMemo(
    () => sections.reduce((n, s) => n + s.items.length, 0),
    [sections],
  );

  const openAdd = () => {
    setEditing(null);
    setSheetOpen(true);
  };

  const openEdit = (a: AddressSummary) => {
    setEditing(a);
    setSheetOpen(true);
  };

  const handleSetDefault = async (a: AddressSummary) => {
    setBusyId(a.id);
    const res = await setDefaultAddress(a.id);
    setBusyId(null);
    if (res.ok) {
      toast.success("Primary address updated");
      load();
    } else {
      toast.error(res.error);
    }
  };

  const handleDelete = async () => {
    if (!toDelete) return;
    setBusyId(toDelete.id);
    const res = await deleteAddress(toDelete.id);
    setBusyId(null);
    setToDelete(null);
    if (res.ok) {
      toast.success("Address removed");
      load();
    } else {
      toast.error(res.error);
    }
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              onClick={() => setFilter(f.value)}
              className={cn(
                "rounded-full border px-3 py-1 text-xs transition-colors v2:text-label v2:font-normal",
                filter === f.value
                  ? "border-primary bg-primary/5 text-foreground v2:border-transparent v2:bg-primary-soft v2:text-primary-soft-foreground"
                  : "text-muted-foreground hover:bg-muted",
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search addresses"
              aria-label="Search addresses"
              className="h-8 w-56 pl-8 text-sm v2:h-9"
            />
          </div>
          <Button size="sm" onClick={openAdd} className="v2:h-9">
            <Plus className="mr-1.5 h-4 w-4" />
            Add address
          </Button>
        </div>
      </div>

      {/* List */}
      {loading ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 v2:hidden">
            {[0, 1].map((i) => (
              <Skeleton key={i} className="h-28 rounded-lg border" />
            ))}
          </div>
          <AddressListV2Skeleton />
        </>
      ) : totalVisible === 0 && query.trim() ? (
        <p className="rounded-lg border border-dashed py-10 text-center text-sm text-muted-foreground v2:rounded-xl">
          No saved address matches &ldquo;{query.trim()}&rdquo;.
        </p>
      ) : totalVisible === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed py-12 text-center v2:rounded-xl v2:bg-card">
          <MapPin className="h-6 w-6 text-muted-foreground" />
          <p className="text-sm font-medium">
            {filter === "ALL" ? "No saved addresses yet" : `No ${KIND_LABEL[filter].toLowerCase()} addresses yet`}
          </p>
          <p className="max-w-xs text-xs text-muted-foreground">
            Save the places you ship from and to. Then fill any booking in one
            tap instead of typing it out again.
          </p>
          <Button size="sm" variant="outline" className="mt-1" onClick={openAdd}>
            <Plus className="mr-1.5 h-4 w-4" />
            Add your first address
          </Button>
        </div>
      ) : (
        <div className="space-y-6">
          {sections.map((section) => (
            <div key={section.kind} className="space-y-2.5">
              <div className="flex items-baseline gap-2">
                <h3 className="text-sm font-semibold v2:text-heading">{KIND_LABEL[section.kind]}</h3>
                <span className="text-xs text-muted-foreground v2:text-meta">
                  {KIND_BLURB[section.kind]}
                </span>
              </div>
              {/* New look: one list per kind, a row per address. */}
              <ul className="hidden divide-y divide-border overflow-hidden rounded-xl bg-card shadow-raised ring-1 ring-border v2:block">
                {section.items.map((a) => (
                  <AddressRowV2
                    key={a.id}
                    address={a}
                    busy={busyId === a.id || booking.pendingKey === a.id}
                    onEdit={() => openEdit(a)}
                    onSetDefault={() => handleSetDefault(a)}
                    onDelete={() => setToDelete(a)}
                    onShip={shipFor(a)}
                  />
                ))}
              </ul>
              <div className="grid gap-3 sm:grid-cols-2 v2:hidden">
                {section.items.map((a) => (
                  <AddressCard
                    key={a.id}
                    address={a}
                    busy={busyId === a.id || booking.pendingKey === a.id}
                    onEdit={() => openEdit(a)}
                    onSetDefault={() => handleSetDefault(a)}
                    onDelete={() => setToDelete(a)}
                    onShip={shipFor(a)}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {booking.dialog}

      <AddressFormSheet
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        party={party}
        editing={editing}
        defaultKind={filter === "ALL" ? undefined : filter}
        onSaved={load}
      />

      <AlertDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this address?</AlertDialogTitle>
            <AlertDialogDescription>
              It will no longer show up when you book. Shipments already booked
              with it are not affected.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

interface AddressCardProps {
  address: AddressSummary;
  busy: boolean;
  onEdit: () => void;
  onSetDefault: () => void;
  onDelete: () => void;
  /** Start a booking to this address. Absent for pickup and billing entries. */
  onShip?: () => void;
}

/** The edit / primary / delete menu, shared by the card and the row. */
function AddressMenu({ address: a, busy, onEdit, onSetDefault, onDelete, onShip }: AddressCardProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 shrink-0 text-muted-foreground"
          aria-label={`Actions for ${a.label || a.contactName || "this address"}`}
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <MoreHorizontal className="h-4 w-4" />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        {onShip && (
          <>
            <DropdownMenuItem onClick={onShip}>
              <Send className="mr-2 h-3.5 w-3.5" />
              Ship to this address
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem onClick={onEdit}>
          <Pencil className="mr-2 h-3.5 w-3.5" />
          Edit
        </DropdownMenuItem>
        {!a.isDefault && (
          <DropdownMenuItem onClick={onSetDefault}>
            <Star className="mr-2 h-3.5 w-3.5" />
            Set as primary
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={onDelete}>
          <Trash2 className="mr-2 h-3.5 w-3.5" />
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function AddressRowV2(props: AddressCardProps) {
  const { address: a, busy, onEdit } = props;
  return (
    <li
      className={cn(
        "grid grid-cols-[minmax(0,15rem)_minmax(0,1fr)_auto] items-center gap-4 px-5 py-3 transition-colors hover:bg-muted/40",
        busy && "opacity-60",
      )}
    >
      <button type="button" onClick={onEdit} className="min-w-0 text-left">
        <span className="flex items-center gap-2">
          <span className="truncate text-label text-foreground">{a.label || a.contactName || "Saved address"}</span>
          {a.isDefault && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary-soft px-2 text-meta leading-5 text-primary-soft-foreground">
              <Star className="size-3" aria-hidden />
              Primary
            </span>
          )}
        </span>
        {a.contactName && a.label && <span className="block truncate text-meta text-muted-foreground">{a.contactName}</span>}
      </button>
      <p className="line-clamp-2 text-body text-muted-foreground">
        {addressLines(a)}
        {a.country && <span className="text-subtle-foreground"> · {a.country}</span>}
      </p>
      <AddressMenu {...props} />
    </li>
  );
}

function AddressCard({ address: a, busy, onEdit, onSetDefault, onDelete, onShip }: AddressCardProps) {
  return (
    <div
      className={cn(
        "group relative rounded-lg border bg-card p-4 transition-colors hover:border-foreground/20",
        a.isDefault && "border-primary/40 bg-primary/3",
        busy && "opacity-60",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">
            {a.label || a.contactName || "Saved address"}
          </p>
          {a.isDefault && (
            <Badge className="mt-1 gap-1 text-[10px] font-normal">
              <Star className="h-2.5 w-2.5" />
              Primary
            </Badge>
          )}
        </div>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 shrink-0 text-muted-foreground"
            >
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <MoreHorizontal className="h-4 w-4" />
              )}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            {onShip && (
              <>
                <DropdownMenuItem onClick={onShip}>
                  <Send className="mr-2 h-3.5 w-3.5" />
                  Ship to this address
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuItem onClick={onEdit}>
              <Pencil className="mr-2 h-3.5 w-3.5" />
              Edit
            </DropdownMenuItem>
            {!a.isDefault && (
              <DropdownMenuItem onClick={onSetDefault}>
                <Star className="mr-2 h-3.5 w-3.5" />
                Set as primary
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="text-destructive focus:text-destructive"
              onClick={onDelete}
            >
              <Trash2 className="mr-2 h-3.5 w-3.5" />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
        {a.contactName && a.label ? `${a.contactName} · ` : ""}
        {addressLines(a)}
      </p>
      <p className="text-xs text-muted-foreground">{a.country}</p>
    </div>
  );
}

/** The new look's list while addresses load: rows as tall as real ones. */
export function AddressListV2Skeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="hidden space-y-2.5 v2:block">
      <Skeleton className="h-5 w-28" />
      <div className="divide-y divide-border overflow-hidden rounded-xl bg-card shadow-raised ring-1 ring-border">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="grid h-15 grid-cols-[minmax(0,15rem)_minmax(0,1fr)_auto] items-center gap-4 px-5">
            <Skeleton className="h-4 w-36" />
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="size-7 rounded-md" />
          </div>
        ))}
      </div>
    </div>
  );
}
