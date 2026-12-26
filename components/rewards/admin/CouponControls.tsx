"use client";

/**
 * The detail page's live controls: pause or switch on, and the org list of an
 * ASSIGNED coupon. Switching on and changing the org list re-verify through
 * Clerk; pausing does not, because stopping a coupon can only save money.
 */

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useReverification } from "@clerk/nextjs";
import { isReverificationCancelledError } from "@clerk/nextjs/errors";
import { Loader2, Pause, Play, Search, X } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  searchOrgsForCouponAction,
  setCouponActiveAction,
  setCouponAssignmentsAction,
} from "@/actions/rewards/adminCoupons.action";

export function CouponActiveToggle({ couponId, isActive }: { couponId: string; isActive: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const setActive = useReverification(setCouponActiveAction);

  return (
    <Button
      variant={isActive ? "outline" : "default"}
      size="sm"
      disabled={pending}
      onClick={() =>
        start(async () => {
          try {
            const result = await setActive(couponId, !isActive);
            if (!result.ok) toast.error(result.message);
            else toast.success(isActive ? "Coupon paused" : "Coupon switched on");
            router.refresh();
          } catch (error) {
            if (!isReverificationCancelledError(error)) toast.error("Could not change the coupon.");
          }
        })
      }
    >
      {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : isActive ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
      {isActive ? "Pause" : "Switch on"}
    </Button>
  );
}

export function CouponAssignments({
  couponId,
  initial,
}: {
  couponId: string;
  initial: { orgId: string; name: string }[];
}) {
  const router = useRouter();
  const [orgs, setOrgs] = useState(initial);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<{ id: string; name: string }[]>([]);
  const [searching, setSearching] = useState(false);
  const [saving, startSave] = useTransition();
  const [emailNew, setEmailNew] = useState(false);
  const save = useReverification(setCouponAssignmentsAction);

  const dirty =
    orgs.length !== initial.length || orgs.some((o) => !initial.find((i) => i.orgId === o.orgId));

  // Debounced search, run from the input's change handler.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const search = (value: string) => {
    setQuery(value);
    if (timer.current) clearTimeout(timer.current);
    const q = value.trim();
    if (q.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    timer.current = setTimeout(async () => {
      const found = await searchOrgsForCouponAction(q);
      setResults(found);
      setSearching(false);
    }, 250);
  };

  return (
    <div className="space-y-3">
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          aria-label="Find an account"
          placeholder="Find an account by name"
          className="pl-8"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        {searching && <Loader2 className="absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-muted-foreground" />}
      </div>

      {results.length > 0 && (
        <div className="divide-y rounded-md border">
          {results.map((r) => {
            const added = orgs.some((o) => o.orgId === r.id);
            return (
              <button
                key={r.id}
                type="button"
                disabled={added}
                onClick={() => {
                  setOrgs((prev) => [...prev, { orgId: r.id, name: r.name }]);
                  search("");
                }}
                className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-muted disabled:opacity-50"
              >
                {r.name}
                <span className="text-xs text-muted-foreground">{added ? "Added" : "Add"}</span>
              </button>
            );
          })}
        </div>
      )}

      <div className="flex min-h-8 flex-wrap gap-2">
        {orgs.length === 0 && <p className="text-sm text-muted-foreground">No accounts yet. Nobody can use this coupon until you add some.</p>}
        {orgs.map((o) => (
          <Badge key={o.orgId} variant="secondary" className="gap-1 pr-1">
            {o.name}
            <button
              type="button"
              aria-label={`Remove ${o.name}`}
              className="rounded p-0.5 hover:bg-muted-foreground/20"
              onClick={() => setOrgs((prev) => prev.filter((p) => p.orgId !== o.orgId))}
            >
              <X className="h-3 w-3" />
            </button>
          </Badge>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Checkbox id="coupon-email-new" checked={emailNew} onCheckedChange={(v) => setEmailNew(v === true)} />
          <Label htmlFor="coupon-email-new" className="text-sm font-normal">
            Also email newly added accounts. They always get an inbox notice.
          </Label>
        </div>
        <Button
          size="sm"
          disabled={!dirty || saving}
          onClick={() =>
            startSave(async () => {
              try {
                const result = await save(couponId, orgs.map((o) => o.orgId), { email: emailNew });
                if (!result.ok) toast.error(result.message);
                else toast.success("Accounts saved");
                router.refresh();
              } catch (error) {
                if (!isReverificationCancelledError(error)) toast.error("Could not save the accounts.");
              }
            })
          }
        >
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          Save accounts
        </Button>
      </div>
    </div>
  );
}
