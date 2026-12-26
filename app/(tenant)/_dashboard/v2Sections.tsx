/**
 * app/(tenant)/_dashboard/v2Sections.tsx
 *
 * The redesigned dashboard's streamed sections. Each is an async server
 * component behind its own Suspense boundary in page.tsx, filling a slot of
 * DashboardLayoutV2 (v2.tsx). Reads are the cached fetchers in
 * lib/dashboard/tenantOverview.ts; nothing here queries directly.
 */

import { cache } from "react";
import Link from "next/link";
import { CheckCircle2, ChevronRight } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Money } from "@/components/ui/money";
import { StatusPill } from "@/components/ui/status-pill";
import { EmptyState } from "@/components/layout/EmptyState";
import {
  getDashboardAlerts,
  getNeedsYouShipments,
  getOnTheWayShipments,
  getOwnBookingDraft,
  type OnTheWayShipmentDTO,
} from "@/lib/dashboard/tenantOverview";
import { getCachedWalletBalance } from "@/lib/wallet/queries";
import { resolveLowBalanceThreshold } from "@/utils/wallet/config";
import { getCurrentOrg } from "@/utils/tenant";
import { rewardsActiveFor } from "@/lib/rewards/flags";
import { getRewardsCompact } from "@/lib/rewards/queries";
import { TONE_DOT, type Tone } from "@/lib/ui/tone";
import { exactIst, timeAgo } from "@/lib/ui/relativeTime";
import {
  SHIPMENT_JOURNEY_STEP,
  SHIPMENT_JOURNEY_STEPS,
  STATUS_CONFIG,
} from "@/utils/statusConfigColors";
import { cn } from "@/lib/utils";

import { DashRow, DashRowList, SHIPMENT_TABLE_GRID } from "./v2";

// ─────────────────────────────────────────────────────────────────────────────
// Needs you
// ─────────────────────────────────────────────────────────────────────────────

interface NeedsYouItem {
  key: string;
  tone: Tone;
  title: React.ReactNode;
  sub: React.ReactNode;
  action?: { label: string; href: string };
}

const dateFmt = new Intl.DateTimeFormat("en-IN", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  timeZone: "Asia/Kolkata",
});

/**
 * Everything that waits on the customer, in the order they should act on it:
 * a half-done booking, money and stuck shipments, then housekeeping. Wrapped
 * in cache() so the section's count and its list share one read per request.
 */
const loadNeedsYou = cache(async (orgId: string, clerkUserId: string | null) => {
  const [shipments, alerts, wallet, draft] = await Promise.all([
    getNeedsYouShipments(orgId),
    getDashboardAlerts(orgId),
    getCachedWalletBalance(orgId),
    clerkUserId ? getOwnBookingDraft(orgId, clerkUserId) : Promise.resolve(null),
  ]);

  const items: NeedsYouItem[] = [];

  if (draft) {
    items.push({
      key: "draft",
      tone: "info",
      title: "You have a booking in progress",
      sub: `Saved ${timeAgo(draft.updatedAt)}. Pick up where you left off.`,
      action: { label: "Resume booking", href: "/book" },
    });
  }

  for (const s of shipments.rows) {
    const route = `${s.fromCity} → ${s.toCity}${s.clientName ? ` · ${s.clientName}` : ""}`;
    if (s.status === "DOCUMENTS_PENDING") {
      items.push({
        key: s.id,
        tone: "warning",
        title: (
          <>
            <span className="font-mono">{s.shipmentNumber}</span>&nbsp;needs documents from you
          </>
        ),
        sub: route,
        action: { label: "Add documents", href: `/shipments/${s.id}` },
      });
    } else if (s.status === "CUSTOMS_HOLD" || s.status === "ON_HOLD") {
      items.push({
        key: s.id,
        tone: "danger",
        title: (
          <>
            <span className="font-mono">{s.shipmentNumber}</span>&nbsp;
            {s.status === "CUSTOMS_HOLD" ? "is held at customs" : "is on hold"}
          </>
        ),
        sub: "Our team is on it and will contact you if anything is needed.",
        action: { label: "View", href: `/shipments/${s.id}` },
      });
    } else if (s.owed !== null) {
      items.push({
        key: s.id,
        tone: "warning",
        title: (
          <>
            <Money amount={s.owed} />
            &nbsp;to pay at the hub for&nbsp;<span className="font-mono">{s.shipmentNumber}</span>
          </>
        ),
        sub: route,
        action: { label: "View", href: `/shipments/${s.id}` },
      });
    }
  }

  const balance = Number(wallet.balance);
  if (wallet.exists && balance < resolveLowBalanceThreshold()) {
    items.push({
      key: "low-balance",
      tone: "warning",
      title: (
        <>
          Your wallet is running low at&nbsp;<Money amount={balance} currency={wallet.currency} />
        </>
      ),
      sub: "Add money so your next booking goes through without a wait.",
      action: { label: "Add money", href: "/wallet" },
    });
  }

  if (alerts.expiringDocs.length > 0) {
    const n = alerts.expiringDocs.length;
    items.push({
      key: "expiring-docs",
      tone: "warning",
      title: n === 1 ? `${alerts.expiringDocs[0].label} expires soon` : `${n} documents expire soon`,
      sub: "Within 30 days. Renew them to keep booking without delays.",
      action: { label: "Review", href: "/document-vault" },
    });
  }

  if (alerts.pendingBaApplicationAt) {
    items.push({
      key: "ba-application",
      tone: "neutral",
      title: "Your Business Associate application is in review",
      sub: `Sent on ${dateFmt.format(new Date(alerts.pendingBaApplicationAt))}. We will let you know here.`,
    });
  }

  // Shipments beyond the ones listed still count.
  const hiddenShipments = Math.max(0, shipments.total - shipments.rows.length);
  return { items, hiddenShipments, count: items.length + hiddenShipments };
});

export async function NeedsYouMeta({ orgId, clerkUserId }: { orgId: string; clerkUserId: string | null }) {
  const { count } = await loadNeedsYou(orgId, clerkUserId);
  if (count === 0) return null;
  return <>{count === 1 ? "1 thing" : `${count} things`}</>;
}

export async function NeedsYouBody({ orgId, clerkUserId }: { orgId: string; clerkUserId: string | null }) {
  const { items, hiddenShipments } = await loadNeedsYou(orgId, clerkUserId);

  if (items.length === 0) {
    return (
      <DashRowList>
        <DashRow
          lead={<CheckCircle2 className="size-4 shrink-0 text-tone-success" />}
          title="Nothing needs you right now"
          sub="When a shipment waits on you, it will show up here first."
        />
      </DashRowList>
    );
  }

  return (
    <>
      <DashRowList>
        {items.map((item, i) => (
          <DashRow
            key={item.key}
            lead={<span aria-hidden className={cn("size-2 shrink-0 rounded-full", TONE_DOT[item.tone])} />}
            title={item.title}
            sub={item.sub}
            right={
              item.action && (
                <Button
                  size="lg"
                  variant={i === 0 ? "default" : "outline"}
                  className="h-8 shrink-0 px-3"
                  asChild
                >
                  <Link href={item.action.href}>{item.action.label}</Link>
                </Button>
              )
            }
          />
        ))}
      </DashRowList>
      {hiddenShipments > 0 && (
        <Link
          href="/shipments"
          className="flex h-11 items-center justify-center gap-1 border-t text-label text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
        >
          {hiddenShipments} more shipment{hiddenShipments === 1 ? "" : "s"} need you
          <ChevronRight className="size-3.5" />
        </Link>
      )}
    </>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// On the way
// ─────────────────────────────────────────────────────────────────────────────

type OnTheWayPromise = Promise<OnTheWayShipmentDTO[]>;

export async function OnTheWayBody({ shipments }: { shipments: OnTheWayPromise }) {
  const rows = await shipments;

  if (rows.length === 0) {
    return (
      <EmptyState
        compact
        title="Shipments on their way will show up here"
        description="Book one and follow it from pickup to the door."
        action={
          <Button size="lg" className="h-9 px-4" asChild>
            <Link href="/book">Book shipment</Link>
          </Button>
        }
      />
    );
  }

  return (
    <ul className="divide-y divide-border">
      {rows.map((s) => {
        const cfg = STATUS_CONFIG[s.status];
        return (
          <li
            key={s.id}
            className={cn(SHIPMENT_TABLE_GRID, "group relative h-14 transition-colors hover:bg-muted/40")}
          >
            <Link
              href={`/shipments/${s.id}`}
              aria-label={`View shipment ${s.shipmentNumber}`}
              className="absolute inset-0 z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            />
            <span className="h-4.5 truncate font-mono text-label text-foreground">{s.shipmentNumber}</span>
            <span className="h-4.5 truncate text-label text-foreground">
              {s.fromCity} <span className="text-subtle-foreground">→</span> {s.toCity}
              {s.clientName && <span className="text-muted-foreground">{` · ${s.clientName}`}</span>}
            </span>
            <StatusPill
              tone={cfg.tone}
              label={cfg.label}
              step={SHIPMENT_JOURNEY_STEP[s.status]}
              steps={SHIPMENT_JOURNEY_STEPS}
            />
            <span
              className="text-right text-meta text-subtle-foreground"
              title={`Updated ${exactIst(s.updatedAt)}`}
            >
              {timeAgo(s.updatedAt)}
            </span>
            <ChevronRight className="size-4 text-subtle-foreground opacity-0 transition-opacity group-hover:opacity-100" />
          </li>
        );
      })}
    </ul>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// At a glance
// ─────────────────────────────────────────────────────────────────────────────

export async function GlanceBalance({ orgId }: { orgId: string }) {
  const wallet = await getCachedWalletBalance(orgId);
  return <Money amount={wallet.balance} currency={wallet.currency} />;
}

export async function GlanceCount({ value }: { value: Promise<number> }) {
  return <>{(await value).toLocaleString("en-IN")}</>;
}

export async function GlanceTotalSub({ value }: { value: Promise<number> }) {
  const n = await value;
  return <>{`${n.toLocaleString("en-IN")} shipment${n === 1 ? "" : "s"} in all`}</>;
}

const rewardsFor = cache(async () => {
  const org = await getCurrentOrg();
  if (!org || !rewardsActiveFor(org)) return null;
  return getRewardsCompact(org);
});

export async function GlanceRewardsValue() {
  const r = await rewardsFor();
  if (!r) return <span className="text-body text-muted-foreground">Not on this account</span>;
  return (
    <span className="flex items-center gap-2">
      <Money amount={r.available} />
      {r.tierName && <Badge variant="secondary">{r.tierName}</Badge>}
    </span>
  );
}

export async function GlanceRewardsSub() {
  const r = await rewardsFor();
  if (!r) return null;
  if (r.next) {
    return (
      <>
        {r.next.threshold - r.next.delivered} more delivered for a <Money amount={r.next.points} /> bonus
      </>
    );
  }
  return <>Every milestone reached. Thank you for shipping with us.</>;
}
