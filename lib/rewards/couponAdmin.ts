/**
 * lib/rewards/couponAdmin.ts
 *
 * What the admin coupon screens read. Server only, admin only: callers check
 * requireArenaAdmin / canSeeMoney first. Discounts given are money material.
 */

import "server-only";

import { prisma } from "@/utils/db";
import { CouponRedemptionStatus, type Coupon } from "@/generated/prisma";

import { istDayString, type CouponFormInput } from "./coupons";

export type CouponState = "ACTIVE" | "PAUSED" | "SCHEDULED" | "ENDED" | "USED_UP";

export function couponState(c: Pick<Coupon, "isActive" | "validFrom" | "validTo" | "maxRedemptions" | "redemptionCount">, now: Date = new Date()): CouponState {
  if (!c.isActive) return "PAUSED";
  if (c.validTo && c.validTo.getTime() < now.getTime()) return "ENDED";
  if (c.maxRedemptions !== null && c.redemptionCount >= c.maxRedemptions) return "USED_UP";
  if (c.validFrom && c.validFrom.getTime() > now.getTime()) return "SCHEDULED";
  return "ACTIVE";
}

export interface CouponListRow {
  id: string;
  title: string;
  code: string | null;
  kind: Coupon["kind"];
  type: Coupon["type"];
  percentOff: number | null;
  maxDiscountRupees: number | null;
  bonusMultiplier: number | null;
  bonusFlatPoints: number | null;
  state: CouponState;
  uses: number;
  maxRedemptions: number | null;
  discountGiven: number;
  bonusPoints: number;
  assignedCount: number;
  validTo: string | null;
  createdAt: string;
}

async function totalsByCoupon(couponIds: string[]) {
  if (couponIds.length === 0) return new Map<string, { discount: number; bonus: number }>();
  const rows = await prisma.couponRedemption.groupBy({
    by: ["couponId"],
    where: { couponId: { in: couponIds }, status: CouponRedemptionStatus.APPLIED },
    _sum: { discountAmount: true, bonusPoints: true },
  });
  return new Map(
    rows.map((r) => [r.couponId, { discount: Number(r._sum.discountAmount ?? 0), bonus: r._sum.bonusPoints ?? 0 }]),
  );
}

export async function listCouponsForAdmin(): Promise<CouponListRow[]> {
  const coupons = await prisma.coupon.findMany({
    orderBy: { createdAt: "desc" },
    take: 200,
    include: { _count: { select: { assignments: true } } },
  });
  const totals = await totalsByCoupon(coupons.map((c) => c.id));
  const now = new Date();

  return coupons.map((c) => ({
    id: c.id,
    title: c.title,
    code: c.code,
    kind: c.kind,
    type: c.type,
    percentOff: c.percentOff,
    maxDiscountRupees: c.maxDiscountRupees,
    bonusMultiplier: c.bonusMultiplier === null ? null : Number(c.bonusMultiplier),
    bonusFlatPoints: c.bonusFlatPoints,
    state: couponState(c, now),
    uses: c.redemptionCount,
    maxRedemptions: c.maxRedemptions,
    discountGiven: totals.get(c.id)?.discount ?? 0,
    bonusPoints: totals.get(c.id)?.bonus ?? 0,
    assignedCount: c._count.assignments,
    validTo: c.validTo?.toISOString() ?? null,
    createdAt: c.createdAt.toISOString(),
  }));
}

export interface CouponDetail {
  coupon: Coupon;
  state: CouponState;
  /** Any redemption ever, released ones included. Locks the code, kind and effect. */
  everUsed: boolean;
  discountGiven: number;
  bonusPoints: number;
  assignments: { orgId: string; name: string }[];
  redemptions: {
    id: string;
    shipmentId: string;
    shipmentNumber: string;
    orgName: string;
    discount: number;
    bonusPoints: number;
    status: CouponRedemptionStatus;
    byName: string | null;
    createdAt: string;
  }[];
}

export async function getCouponForAdmin(id: string): Promise<CouponDetail | null> {
  const coupon = await prisma.coupon.findUnique({ where: { id } });
  if (!coupon) return null;

  const [totals, assignments, redemptions, anyUse] = await Promise.all([
    totalsByCoupon([id]),
    prisma.couponAssignment.findMany({
      where: { couponId: id },
      orderBy: { createdAt: "asc" },
      select: { orgId: true, org: { select: { name: true, companyName: true } } },
    }),
    prisma.couponRedemption.findMany({
      where: { couponId: id },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: {
        id: true,
        discountAmount: true,
        bonusPoints: true,
        status: true,
        createdByName: true,
        createdAt: true,
        shipment: { select: { id: true, shipmentNumber: true } },
        org: { select: { name: true, companyName: true } },
      },
    }),
    prisma.couponRedemption.findFirst({ where: { couponId: id }, select: { id: true } }),
  ]);

  return {
    coupon,
    state: couponState(coupon),
    everUsed: anyUse !== null,
    discountGiven: totals.get(id)?.discount ?? 0,
    bonusPoints: totals.get(id)?.bonus ?? 0,
    assignments: assignments.map((a) => ({ orgId: a.orgId, name: a.org.companyName || a.org.name })),
    redemptions: redemptions.map((r) => ({
      id: r.id,
      shipmentId: r.shipment.id,
      shipmentNumber: r.shipment.shipmentNumber,
      orgName: r.org.companyName || r.org.name,
      discount: Number(r.discountAmount),
      bonusPoints: r.bonusPoints,
      status: r.status,
      byName: r.createdByName,
      createdAt: r.createdAt.toISOString(),
    })),
  };
}

/** A saved coupon as the admin form's values. */
export function couponToForm(c: Coupon): CouponFormInput {
  const str = (n: number | null) => (n === null ? "" : String(n));
  return {
    code: c.code ?? "",
    title: c.title,
    kind: c.kind,
    type: c.type,
    percentOff: str(c.percentOff),
    maxDiscountRupees: str(c.maxDiscountRupees),
    bonusMultiplier: c.bonusMultiplier === null ? "" : String(Number(c.bonusMultiplier)),
    bonusFlatPoints: str(c.bonusFlatPoints),
    audience: c.audience,
    mode: c.mode ?? "",
    countries: c.countries.join(", "),
    minGrossTotal: str(c.minGrossTotal),
    newOrgsOnly: c.newOrgsOnly,
    firstBookingOnly: c.firstBookingOnly,
    validFrom: istDayString(c.validFrom),
    validTo: istDayString(c.validTo),
    maxRedemptions: str(c.maxRedemptions),
    maxPerOrg: str(c.maxPerOrg),
  };
}
