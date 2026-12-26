"use client";

/**
 * components/rewards/admin/SettingsEditor.tsx
 *
 * Edit the program's numbers as a draft, simulate them against real bookings,
 * then publish them as a new version (rewardsSystem.md 17 and 20).
 *
 * The draft lives only in this page until published. Every field is checked
 * against the hard bounds as it is typed (lib/rewards/configSchema.ts, the
 * same check the server runs). Publishing shows a before and after list and
 * needs an explicit confirm, then a Clerk re-verification if the admin has not
 * verified in the last 10 minutes.
 */

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useReverification } from "@clerk/nextjs";
import { isReverificationCancelledError } from "@clerk/nextjs/errors";
import { FlaskConical, Loader2, Plus, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { publishRewardsConfigAction, simulateRewardsConfigAction } from "@/actions/rewards/adminSettings.action";
import { REWARDS_BOUNDS } from "@/lib/rewards/config";
import { diffKnobs, SCORE_FACTOR_KEYS, SCORE_FACTOR_LABELS, validateKnobs, type RewardKnobs } from "@/lib/rewards/configSchema";
import type { SimulationResult } from "@/lib/rewards/simulate";

import { Field } from "./Field";

type Path = (string | number)[];

function getAt(obj: unknown, path: Path): unknown {
  return path.reduce<unknown>((o, k) => (o as Record<string | number, unknown> | undefined)?.[k], obj);
}

function setAt<T>(obj: T, path: Path, value: unknown): T {
  const next = structuredClone(obj) as Record<string | number, unknown>;
  let cur = next;
  for (let i = 0; i < path.length - 1; i++) cur = cur[path[i]] as Record<string | number, unknown>;
  cur[path[path.length - 1]] = value;
  return next as T;
}

const bound = (b: readonly [number, number]) => `${b[0].toLocaleString("en-IN")} to ${b[1].toLocaleString("en-IN")}`;

function inr(n: number) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(n);
}
function share(n: number | null) {
  return n === null ? "None" : `${(n * 100).toFixed(1)}%`;
}

export function SettingsEditor({ initial, liveVersion, tiersOn }: { initial: RewardKnobs; liveVersion: string; tiersOn: boolean }) {
  const router = useRouter();
  const [k, setK] = useState<RewardKnobs>(initial);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [note, setNote] = useState("");
  const [publishing, startPublish] = useTransition();
  const publish = useReverification(publishRewardsConfigAction);

  const checked = useMemo(() => validateKnobs(k), [k]);
  const errors = checked.ok ? {} : checked.errors;
  const changes = useMemo(() => (checked.ok ? diffKnobs(initial, checked.knobs) : []), [checked, initial]);

  const num = (path: Path) => {
    const v = getAt(k, path);
    return typeof v === "number" && Number.isFinite(v) ? String(v) : "";
  };
  const setNum = (path: Path, raw: string) => setK((prev) => setAt(prev, path, raw.trim() === "" ? Number.NaN : Number(raw)));
  const err = (path: Path) => errors[path.join(".")];

  // A plain function, not a component: a component defined in here would be
  // a new type every render and the input would lose focus on each keystroke.
  const numField = ({ path, label, hint, step = "any" }: { path: Path; label: string; hint?: string; step?: string }) => {
    const id = path.join("-");
    return (
      <Field key={id} id={id} label={label} error={err(path)} hint={hint}>
        <Input id={id} type="number" inputMode="decimal" step={step} value={num(path)} onChange={(e) => setNum(path, e.target.value)} />
      </Field>
    );
  };

  const doPublish = () =>
    startPublish(async () => {
      try {
        const result = await publish({ knobs: k, note, basedOn: liveVersion });
        if (!result.ok) {
          toast.error(result.message);
          return;
        }
        toast.success(`Published as version ${result.version}. Every server picks it up within a minute.`);
        setConfirmOpen(false);
        setNote("");
        router.refresh();
      } catch (error) {
        if (!isReverificationCancelledError(error)) toast.error("Could not publish. Please try again.");
      }
    });

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Earning</CardTitle>
          <CardDescription>How points are worked out on every booking (section 6).</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {numField({ path: ["interimEarnPct"], label: "Earn rate without tiers, %", hint: `${bound(REWARDS_BOUNDS.interimEarnPct)}. Used while tiers are off.` })}
          {numField({ path: ["expiryMonths"], label: "Expiry without tiers, months", hint: bound(REWARDS_BOUNDS.expiryMonths), step: "1" })}
          {numField({ path: ["payAtHubMultiplier"], label: "Pay at hub multiplier", hint: `${bound(REWARDS_BOUNDS.payAtHubMultiplier)}. 0.8 earns 80% of the rate.` })}
          {numField({ path: ["maxEarnPct"], label: "Everyday earn ceiling, %", hint: bound(REWARDS_BOUNDS.maxEarnPct) })}
          {numField({ path: ["campaignMaxPct"], label: "Boosted earn ceiling, %", hint: `${bound(REWARDS_BOUNDS.campaignMaxPct)}. Campaigns and bonus coupons only.` })}
          {numField({ path: ["maxPointsPerShipment"], label: "Most points per shipment", hint: bound(REWARDS_BOUNDS.maxPointsPerShipment), step: "1" })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Tiers</CardTitle>
          <CardDescription>
            {tiersOn ? "In force." : "Tiers are switched off in this deployment (REWARDS_TIERS_ENABLED); these apply once it is on."} The
            first tier starts at 0. A tier key is stored on ledger rows, so rename a tier by its name, not its key.
            {err(["tiers"]) && <span className="block text-destructive">{err(["tiers"])}</span>}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Key</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Score from</TableHead>
                <TableHead>Earn rate, %</TableHead>
                <TableHead>Expiry, months</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {k.tiers.map((t, i) => (
                <TableRow key={i}>
                  {(["key", "name"] as const).map((f) => (
                    <TableCell key={f} className="align-top">
                      <Input
                        aria-label={`Tier ${i + 1} ${f}`}
                        value={t[f]}
                        onChange={(e) => setK((prev) => setAt(prev, ["tiers", i, f], f === "key" ? e.target.value.toUpperCase() : e.target.value))}
                      />
                      {err(["tiers", i, f]) && <p className="mt-1 text-xs text-destructive">{err(["tiers", i, f])}</p>}
                    </TableCell>
                  ))}
                  {(["minScore", "earnPct", "expiryMonths"] as const).map((f) => (
                    <TableCell key={f} className="align-top">
                      <Input aria-label={`Tier ${i + 1} ${f}`} type="number" step="any" value={num(["tiers", i, f])} onChange={(e) => setNum(["tiers", i, f], e.target.value)} />
                      {err(["tiers", i, f]) && <p className="mt-1 text-xs text-destructive">{err(["tiers", i, f])}</p>}
                    </TableCell>
                  ))}
                  <TableCell className="align-top">
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove tier ${i + 1}`}
                      disabled={k.tiers.length <= REWARDS_BOUNDS.tierCount[0]}
                      onClick={() => setK((prev) => ({ ...prev, tiers: prev.tiers.filter((_, j) => j !== i) }))}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Button
            variant="outline"
            size="sm"
            disabled={k.tiers.length >= REWARDS_BOUNDS.tierCount[1]}
            onClick={() =>
              setK((prev) => ({
                ...prev,
                tiers: [...prev.tiers, { key: "", name: "", minScore: Math.min(1000, (prev.tiers.at(-1)?.minScore ?? 0) + 100), earnPct: prev.tiers.at(-1)?.earnPct ?? 1, expiryMonths: 12 }],
              }))
            }
          >
            <Plus className="h-4 w-4" />
            Add tier
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Loyalty score</CardTitle>
          <CardDescription>
            Worked out on the 1st of each month from the last 12 months (section 5.1). Weights are percents and must add up to 100.
            {err(["score", "weights"]) && <span className="block text-destructive">{err(["score", "weights"])}</span>}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {SCORE_FACTOR_KEYS.map((f) =>
              numField({ path: ["score", "weights", f], label: `Weight: ${SCORE_FACTOR_LABELS[f]}` }),
            )}
          </div>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {numField({ path: ["score", "spendTarget"], label: "Spend for full marks, ₹", step: "1" })}
            {numField({ path: ["score", "countTarget"], label: "Delivered shipments for full marks", step: "1" })}
            {numField({ path: ["score", "tenureMonths"], label: "Months since first delivery for full marks", step: "1" })}
            {numField({ path: ["score", "cancelRateCeiling"], label: "Cancellation rate that scores zero", hint: "0.25 means 25%." })}
            {numField({ path: ["score", "heldPenaltyPerBooking"], label: "Penalty per booking put on hold", step: "1" })}
            {numField({ path: ["score", "heldPenaltyCap"], label: "Most penalty", step: "1" })}
            {numField({ path: ["score", "downgradeGraceMonths"], label: "Months below a tier before it drops", hint: bound(REWARDS_BOUNDS.downgradeGraceMonths), step: "1" })}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Using points</CardTitle>
          <CardDescription>Per mode, at checkout (section 8).</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {numField({ path: ["redeem", "domestic", "minTotal"], label: "Domestic: smallest booking, ₹", step: "1" })}
          {numField({ path: ["redeem", "domestic", "capPct"], label: "Domestic: most paid in points, %", hint: bound(REWARDS_BOUNDS.redeemCapPct) })}
          {numField({ path: ["redeem", "international", "minTotal"], label: "International: smallest booking, ₹", step: "1" })}
          {numField({ path: ["redeem", "international", "capPct"], label: "International: most paid in points, %", hint: bound(REWARDS_BOUNDS.redeemCapPct) })}
          {numField({ path: ["redeem", "minPoints"], label: "Balance needed to use points", hint: bound(REWARDS_BOUNDS.minPoints), step: "1" })}
          {numField({ path: ["redeem", "maxDiscountShareOfMarkup"], label: "Most of the markup discounts may use", hint: `${bound(REWARDS_BOUNDS.maxDiscountShareOfMarkup)}. 0.5 is half.` })}
          {numField({ path: ["redeem", "refundMinValidityDays"], label: "Refunded points last at least, days", hint: bound(REWARDS_BOUNDS.refundMinValidityDays), step: "1" })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Bonuses</CardTitle>
          <CardDescription>
            One-time and milestone bonuses (section 12). Milestones count delivered shipments.
            {err(["milestones"]) && <span className="block text-destructive">{err(["milestones"])}</span>}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid gap-5 sm:grid-cols-2">
            {numField({ path: ["welcomeBonus"], label: "Welcome bonus", hint: `${bound(REWARDS_BOUNDS.welcomeBonus)}. 0 turns it off.`, step: "1" })}
            {numField({ path: ["anniversaryBonus"], label: "Anniversary bonus", hint: `${bound(REWARDS_BOUNDS.anniversaryBonus)}. 0 turns it off.`, step: "1" })}
          </div>
          <PairTable
            title="Milestones"
            headA="Delivered shipments"
            headB="Bonus points"
            rows={k.milestones.map((m) => [m.threshold, m.points])}
            errorAt={(i, col) => err(["milestones", i, col === 0 ? "threshold" : "points"])}
            onChange={(i, col, raw) => setNum(["milestones", i, col === 0 ? "threshold" : "points"], raw)}
            onRemove={(i) => setK((prev) => ({ ...prev, milestones: prev.milestones.filter((_, j) => j !== i) }))}
            onAdd={() => setK((prev) => ({ ...prev, milestones: [...prev.milestones, { threshold: (prev.milestones.at(-1)?.threshold ?? 0) + 50, points: 500 }] }))}
            max={REWARDS_BOUNDS.milestoneCount[1]}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Wallet top-up bonus</CardTitle>
          <CardDescription>
            Points for topping up, unlocked once the amount is spent on bookings (section 12.4). Applies only while
            REWARDS_TOPUP_BONUS_ENABLED is on.
            {err(["topUp", "slabs"]) && <span className="block text-destructive">{err(["topUp", "slabs"])}</span>}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <PairTable
            title="Slabs"
            headA="Top-up from, ₹"
            headB="Bonus, %"
            rows={k.topUp.slabs.map((s) => [s.minAmount, s.pct])}
            errorAt={(i, col) => err(["topUp", "slabs", i, col === 0 ? "minAmount" : "pct"])}
            onChange={(i, col, raw) => setNum(["topUp", "slabs", i, col === 0 ? "minAmount" : "pct"], raw)}
            onRemove={(i) => setK((prev) => ({ ...prev, topUp: { ...prev.topUp, slabs: prev.topUp.slabs.filter((_, j) => j !== i) } }))}
            onAdd={() => setK((prev) => ({ ...prev, topUp: { ...prev.topUp, slabs: [...prev.topUp.slabs, { minAmount: (prev.topUp.slabs.at(-1)?.minAmount ?? 0) + 25000, pct: 1 }] } }))}
            max={REWARDS_BOUNDS.topUpSlabCount[1]}
          />
          <div className="grid gap-5 sm:grid-cols-2">
            {numField({ path: ["topUp", "maxPerTopUp"], label: "Most per top-up, points", hint: bound(REWARDS_BOUNDS.topUpCap), step: "1" })}
            {numField({ path: ["topUp", "maxPerMonth"], label: "Most per account per month, points", hint: bound(REWARDS_BOUNDS.topUpCap), step: "1" })}
          </div>
        </CardContent>
      </Card>

      <Simulator knobs={k} valid={checked.ok} />

      <div className="sticky bottom-0 z-10 -mx-6 flex flex-wrap items-center justify-between gap-3 border-t bg-background/95 px-6 py-3 backdrop-blur">
        <p className="text-sm text-muted-foreground">
          {!checked.ok
            ? `${Object.keys(errors).length} field${Object.keys(errors).length === 1 ? "" : "s"} to fix before publishing.`
            : changes.length === 0
              ? `No changes. In force: ${liveVersion}.`
              : `${changes.length} change${changes.length === 1 ? "" : "s"} not published yet.`}
        </p>
        <div className="flex gap-2">
          <Button variant="ghost" disabled={changes.length === 0 && checked.ok} onClick={() => setK(initial)}>
            Discard changes
          </Button>
          <Button disabled={!checked.ok || changes.length === 0} onClick={() => setConfirmOpen(true)}>
            <Upload className="h-4 w-4" />
            Review and publish
          </Button>
        </div>
      </div>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Publish these numbers?</DialogTitle>
            <DialogDescription>
              They apply to new bookings and ledger entries from now. Points already earned keep their amounts and dates.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-80 overflow-y-auto rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Setting</TableHead>
                  <TableHead>Now</TableHead>
                  <TableHead>After</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {changes.map((c) => (
                  <TableRow key={c.path}>
                    <TableCell className="font-medium">{c.label}</TableCell>
                    <TableCell className="text-muted-foreground">{c.before}</TableCell>
                    <TableCell>{c.after}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="publish-note">Why (kept with the version)</Label>
            <Textarea id="publish-note" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="For example: tier numbers agreed with management on 10 Jan" />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirmOpen(false)} disabled={publishing}>
              Cancel
            </Button>
            <Button onClick={doPublish} disabled={publishing}>
              {publishing && <Loader2 className="h-4 w-4 animate-spin" />}
              Publish
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function PairTable({
  title,
  headA,
  headB,
  rows,
  errorAt,
  onChange,
  onRemove,
  onAdd,
  max,
}: {
  title: string;
  headA: string;
  headB: string;
  rows: [number, number][];
  errorAt: (i: number, col: 0 | 1) => string | undefined;
  onChange: (i: number, col: 0 | 1, raw: string) => void;
  onRemove: (i: number) => void;
  onAdd: () => void;
  max: number;
}) {
  const show = (n: number) => (Number.isFinite(n) ? String(n) : "");
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">{title}</p>
      {rows.length === 0 && <p className="text-sm text-muted-foreground">None.</p>}
      {rows.map(([a, b], i) => (
        <div key={i} className="grid grid-cols-[1fr_1fr_auto] items-start gap-2">
          {([a, b] as const).map((v, col) => (
            <div key={col}>
              <Input aria-label={`${title} ${i + 1}: ${col === 0 ? headA : headB}`} placeholder={col === 0 ? headA : headB} type="number" step="any" value={show(v)} onChange={(e) => onChange(i, col as 0 | 1, e.target.value)} />
              {errorAt(i, col as 0 | 1) && <p className="mt-1 text-xs text-destructive">{errorAt(i, col as 0 | 1)}</p>}
            </div>
          ))}
          <Button variant="ghost" size="icon" aria-label={`Remove ${title.toLowerCase()} ${i + 1}`} onClick={() => onRemove(i)}>
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      ))}
      <Button variant="outline" size="sm" onClick={onAdd} disabled={rows.length >= max}>
        <Plus className="h-4 w-4" />
        Add
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------------------

function Simulator({ knobs, valid }: { knobs: RewardKnobs; valid: boolean }) {
  const [months, setMonths] = useState("6");
  const [result, setResult] = useState<SimulationResult | null>(null);
  const [running, startRun] = useTransition();

  const run = () =>
    startRun(async () => {
      const r = await simulateRewardsConfigAction({ knobs, months: Number(months) });
      if (!r.ok) {
        toast.error(r.message);
        return;
      }
      setResult(r.result);
    });

  const rows: { label: string; live: string; draft: string }[] = result
    ? [
        { label: "Points earned on bookings", live: inr(result.live.pointsIssued), draft: inr(result.draft.pointsIssued) },
        { label: "As a share of markup earned", live: share(result.live.costShareOfMarkup), draft: share(result.draft.costShareOfMarkup) },
        {
          label: "Average rate on freight",
          live: result.live.averageRatePct === null ? "None" : `${result.live.averageRatePct.toFixed(2)}%`,
          draft: result.draft.averageRatePct === null ? "None" : `${result.draft.averageRatePct.toFixed(2)}%`,
        },
      ]
    : [];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Simulator</CardTitle>
        <CardDescription>
          Replays real bookings and every account&apos;s current score through these numbers, next to the live ones. Nothing is
          written. Bonuses and campaigns are left out; tiers are placed without the downgrade grace.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="sim-months">Bookings from the last</Label>
            <Select value={months} onValueChange={setMonths}>
              <SelectTrigger id="sim-months" className="w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="3">3 months</SelectItem>
                <SelectItem value="6">6 months</SelectItem>
                <SelectItem value="12">12 months</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Button variant="outline" onClick={run} disabled={!valid || running}>
            {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <FlaskConical className="h-4 w-4" />}
            Run simulation
          </Button>
        </div>

        {running && !result && (
          <div className="space-y-2">
            <Skeleton className="h-4 w-64" />
            <Skeleton className="h-24 w-full" />
          </div>
        )}

        {result && (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {result.shipments.toLocaleString("en-IN")} bookings from {result.orgs.toLocaleString("en-IN")} accounts over {result.months} months, on{" "}
              {inr(result.markupEarned)} of markup.
              {result.truncated ? " Only the latest 20,000 bookings were used." : ""}
              {result.liveIsInterim ? " Tiers are off, so the live side is the interim rate for everyone." : ""}
            </p>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead />
                  <TableHead className="text-right">Live</TableHead>
                  <TableHead className="text-right">Draft</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.label}>
                    <TableCell>{r.label}</TableCell>
                    <TableCell className="text-right">{r.live}</TableCell>
                    <TableCell className="text-right font-medium">{r.draft}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="grid gap-4 sm:grid-cols-2">
              {(["live", "draft"] as const).map((side) => (
                <div key={side} className="rounded-md border p-3">
                  <p className="mb-2 text-sm font-medium">{side === "live" ? "Accounts by tier, live" : "Accounts by tier, draft"}</p>
                  <ul className="space-y-1 text-sm">
                    {result[side].tiers.map((t) => (
                      <li key={t.name} className="flex justify-between">
                        <span className="text-muted-foreground">{t.name}</span>
                        <span>{t.orgs.toLocaleString("en-IN")}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
