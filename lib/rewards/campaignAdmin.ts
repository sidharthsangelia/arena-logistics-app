/**
 * lib/rewards/campaignAdmin.ts
 *
 * Campaign reads for the admin screens. Server only, admin only.
 */

import "server-only";

import { prisma } from "@/utils/db";
import { RewardTxnStatus, RewardTxnType } from "@/generated/prisma";

import { campaignState, istDayOf, lastDayOf, type CampaignFormInput, type CampaignState } from "./campaigns";

export interface CampaignListRow {
  id: string;
  name: string;
  multiplier: number;
  audienceLine: string;
  state: CampaignState;
  firstDay: string;
  lastDay: string;
  bookings: number;
  bonusPoints: number;
}

const AUDIENCE: Record<string, string> = { ALL: "Everyone", STANDARD: "Standard accounts", BA: "Business associates" };

function audienceLine(c: { audience: string; prepaidOnly: boolean; tiers: string[] }, tierNames: Map<string, string>): string {
  const parts = [AUDIENCE[c.audience] ?? c.audience];
  if (c.prepaidOnly) parts.push("wallet payers only");
  if (c.tiers.length) parts.push(c.tiers.map((t) => tierNames.get(t) ?? t).join(", "));
  return parts.join(", ");
}

async function usage(ids: string[]) {
  const rows = await prisma.rewardTransaction.groupBy({
    by: ["campaignId"],
    where: { campaignId: { in: ids }, type: RewardTxnType.EARN, status: { not: RewardTxnStatus.VOIDED } },
    _count: { _all: true },
    _sum: { campaignBonusPoints: true },
  });
  return new Map(rows.map((r) => [r.campaignId, { bookings: r._count._all, bonusPoints: r._sum.campaignBonusPoints ?? 0 }]));
}

export async function listCampaignsForAdmin(tierNames: Map<string, string>, now: Date = new Date()): Promise<CampaignListRow[]> {
  const rows = await prisma.rewardCampaign.findMany({ orderBy: [{ startsAt: "desc" }], take: 200 });
  const used = await usage(rows.map((r) => r.id));
  return rows.map((c) => ({
    id: c.id,
    name: c.name,
    multiplier: Number(c.multiplier),
    audienceLine: audienceLine(c, tierNames),
    state: campaignState(c, now),
    firstDay: istDayOf(c.startsAt),
    lastDay: lastDayOf(c.endsAt),
    bookings: used.get(c.id)?.bookings ?? 0,
    bonusPoints: used.get(c.id)?.bonusPoints ?? 0,
  }));
}

export interface CampaignDetailData extends CampaignListRow {
  bannerText: string | null;
  showBanner: boolean;
  maxShipmentsPerOrg: number | null;
  isActive: boolean;
  orgsReached: number;
  createdByName: string | null;
  updatedByName: string | null;
  recent: { shipmentId: string; shipmentNumber: string; orgName: string; points: number; createdAt: string }[];
}

export async function getCampaignForAdmin(id: string, tierNames: Map<string, string>, now: Date = new Date()): Promise<CampaignDetailData | null> {
  const c = await prisma.rewardCampaign.findUnique({ where: { id } });
  if (!c) return null;
  const [used, orgs, recent] = await Promise.all([
    usage([id]),
    prisma.rewardTransaction.findMany({
      where: { campaignId: id, type: RewardTxnType.EARN, status: { not: RewardTxnStatus.VOIDED } },
      distinct: ["orgId"],
      select: { orgId: true },
    }),
    prisma.rewardTransaction.findMany({
      where: { campaignId: id, type: RewardTxnType.EARN },
      orderBy: { createdAt: "desc" },
      take: 25,
      select: {
        campaignBonusPoints: true,
        createdAt: true,
        org: { select: { name: true, companyName: true } },
        shipment: { select: { id: true, shipmentNumber: true } },
      },
    }),
  ]);
  return {
    id: c.id,
    name: c.name,
    multiplier: Number(c.multiplier),
    audienceLine: audienceLine(c, tierNames),
    state: campaignState(c, now),
    firstDay: istDayOf(c.startsAt),
    lastDay: lastDayOf(c.endsAt),
    bookings: used.get(id)?.bookings ?? 0,
    bonusPoints: used.get(id)?.bonusPoints ?? 0,
    bannerText: c.bannerText,
    showBanner: c.showBanner,
    maxShipmentsPerOrg: c.maxShipmentsPerOrg,
    isActive: c.isActive,
    orgsReached: orgs.length,
    createdByName: c.createdByName,
    updatedByName: c.updatedByName,
    recent: recent.flatMap((r) =>
      r.shipment
        ? [
            {
              shipmentId: r.shipment.id,
              shipmentNumber: r.shipment.shipmentNumber,
              orgName: r.org.companyName || r.org.name,
              points: r.campaignBonusPoints ?? 0,
              createdAt: r.createdAt.toISOString(),
            },
          ]
        : [],
    ),
  };
}

export async function campaignToForm(id: string): Promise<CampaignFormInput | null> {
  const c = await prisma.rewardCampaign.findUnique({ where: { id } });
  if (!c) return null;
  return {
    name: c.name,
    bannerText: c.bannerText ?? "",
    showBanner: c.showBanner,
    multiplier: String(Number(c.multiplier)),
    audience: c.audience,
    prepaidOnly: c.prepaidOnly,
    tiers: c.tiers,
    startsOn: istDayOf(c.startsAt),
    endsOn: lastDayOf(c.endsAt),
    maxShipmentsPerOrg: c.maxShipmentsPerOrg == null ? "" : String(c.maxShipmentsPerOrg),
  };
}
