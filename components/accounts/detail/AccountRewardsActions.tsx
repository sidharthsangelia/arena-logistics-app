"use client";

/**
 * Admin controls on an account's rewards card (rewardsSystem.md 17): add or
 * remove points by hand, pin a tier, release a pin. Each one re-verifies
 * through Clerk and is written to the rewards audit log.
 */

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useReverification } from "@clerk/nextjs";
import { isReverificationCancelledError } from "@clerk/nextjs/errors";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Field } from "@/components/rewards/admin/Field";
import { adjustOrgPointsAction, pinOrgTierAction, removeOrgTierPinAction } from "@/actions/rewards/adminAccounts.action";

type Run = (fn: () => Promise<{ ok: true } | { ok: false; message: string }>, done: string, after?: () => void) => void;

function useRun(): [boolean, Run] {
  const router = useRouter();
  const [pending, start] = useTransition();
  const run: Run = (fn, done, after) =>
    start(async () => {
      try {
        const result = await fn();
        if (!result.ok) {
          toast.error(result.message);
          return;
        }
        toast.success(done);
        after?.();
        router.refresh();
      } catch (error) {
        if (!isReverificationCancelledError(error)) toast.error("Something went wrong. Please try again.");
      }
    });
  return [pending, run];
}

function AdjustDialog({ orgId }: { orgId: string }) {
  const [open, setOpen] = useState(false);
  const [direction, setDirection] = useState<"credit" | "debit">("credit");
  const [points, setPoints] = useState("");
  const [reason, setReason] = useState("");
  const [pending, run] = useRun();
  const adjust = useReverification(adjustOrgPointsAction);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          Adjust points
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Adjust points</DialogTitle>
          <DialogDescription>
            Added points are usable at once and last as long as this account&apos;s tier allows. The customer gets a notification
            with your reason.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="adj-direction" label="Add or remove">
            <Select value={direction} onValueChange={(v) => setDirection(v as "credit" | "debit")}>
              <SelectTrigger id="adj-direction">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="credit">Add points</SelectItem>
                <SelectItem value="debit">Remove points</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field id="adj-points" label="Points" hint="1 point is ₹1.">
            <Input id="adj-points" inputMode="numeric" value={points} onChange={(e) => setPoints(e.target.value.replace(/\D/g, ""))} />
          </Field>
          <div className="sm:col-span-2">
            <Field id="adj-reason" label="Reason" hint="5 to 200 characters. The customer sees it.">
              <Textarea id="adj-reason" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
            </Field>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
            Cancel
          </Button>
          <Button
            disabled={pending || !points}
            onClick={() =>
              run(
                () => adjust({ orgId, direction, points: Number(points), reason }),
                direction === "credit" ? "Points added" : "Points removed",
                () => {
                  setOpen(false);
                  setPoints("");
                  setReason("");
                },
              )
            }
          >
            {pending && <Loader2 className="h-4 w-4 animate-spin" />}
            {direction === "credit" ? "Add points" : "Remove points"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PinDialog({ orgId, tiers, pinned }: { orgId: string; tiers: { key: string; name: string }[]; pinned: boolean }) {
  const [open, setOpen] = useState(false);
  const [tier, setTier] = useState(tiers[tiers.length - 1]?.key ?? "");
  const [until, setUntil] = useState("");
  const [reason, setReason] = useState("");
  const [pending, run] = useRun();
  const pin = useReverification(pinOrgTierAction);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          {pinned ? "Change pin" : "Pin a tier"}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Pin a tier</DialogTitle>
          <DialogDescription>
            The account earns in this tier until the end date, whatever its score. A new pin replaces the old one. The monthly score
            still runs and is kept for when the pin ends.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="pin-tier" label="Tier">
            <Select value={tier} onValueChange={setTier}>
              <SelectTrigger id="pin-tier">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {tiers.map((t) => (
                  <SelectItem key={t.key} value={t.key}>
                    {t.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field id="pin-until" label="Last day (IST)" hint="At most a year ahead.">
            <Input id="pin-until" type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
          </Field>
          <div className="sm:col-span-2">
            <Field id="pin-reason" label="Reason" hint="5 to 200 characters. Kept in the audit log.">
              <Textarea id="pin-reason" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
            </Field>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
            Cancel
          </Button>
          <Button
            disabled={pending || !tier || !until}
            onClick={() =>
              run(() => pin({ orgId, tier, until, reason }), "Tier pinned", () => {
                setOpen(false);
                setReason("");
              })
            }
          >
            {pending && <Loader2 className="h-4 w-4 animate-spin" />}
            Pin tier
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReleasePin({ orgId }: { orgId: string }) {
  const [pending, run] = useRun();
  const remove = useReverification(removeOrgTierPinAction);
  return (
    <Button variant="ghost" size="sm" disabled={pending} onClick={() => run(() => remove(orgId), "Pin released")}>
      {pending && <Loader2 className="h-4 w-4 animate-spin" />}
      Release pin
    </Button>
  );
}

export function AccountRewardsActions({
  orgId,
  tiers,
  tiersOn,
  pinned,
}: {
  orgId: string;
  tiers: { key: string; name: string }[];
  tiersOn: boolean;
  pinned: boolean;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      <AdjustDialog orgId={orgId} />
      {tiersOn && <PinDialog orgId={orgId} tiers={tiers} pinned={pinned} />}
      {tiersOn && pinned && <ReleasePin orgId={orgId} />}
    </div>
  );
}
