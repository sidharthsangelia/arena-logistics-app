"use server";

/**
 * actions/book/bookingSeed.action.ts
 *
 * Starts a booking from a rate card, a past shipment (Book again) or an
 * address book entry (docs/uiUxReview.md 7.11). Loads and checks the source on
 * the server, builds the form data with lib/booking/seed.ts, and saves it as
 * the user's booking draft. The browser then opens /book, which resumes the
 * draft like any other, so refresh, back and a second tab all keep working.
 *
 * Only one draft is kept per user. If one exists and `replace` is false,
 * nothing is written and the caller asks the customer first.
 *
 * Nothing here is trusted for money. A rate seed's service is a preference the
 * Rates step shows first; the price charged comes from the carrier at Pay.
 */

import * as Sentry from "@sentry/nextjs";
import { z } from "zod";

import type { Prisma } from "@/generated/prisma";
import { prisma } from "@/utils/db";
import { resolveOrgContext } from "@/actions/book/resolveOrg";
import { ok, fail, type ActionResult } from "@/types/booking";
import { serviceOptionShape } from "@/types/booking.schema";
import type { BookingFormData, BookingOrgContext, ClientSummary } from "@/types/booking.types";
import {
  SEED_START_STEP,
  draftLabel,
  formDataFromAddress,
  formDataFromRate,
  formDataFromShipment,
  type BookingSeedInput,
  type SeedAddress,
  type StartBookingResult,
} from "@/lib/booking/seed";

const id = z.string().trim().min(1).max(64);
const text = z.string().trim().max(120);
const positive = z.number().finite().positive().max(100_000);

const seedSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("rate"),
    mode: z.enum(["INTERNATIONAL", "DOMESTIC"]),
    origin: z.object({ pincode: text, city: text }),
    destination: z.object({ country: text, pincode: text, city: text }),
    boxes: z
      .array(
        z.object({
          quantity: z.number().int().min(1).max(999),
          weightKg: positive,
          lengthCm: positive,
          widthCm: positive,
          heightCm: positive,
        }),
      )
      .min(1)
      .max(50),
    declaredValue: z.number().finite().nonnegative().max(100_000_000).nullable(),
    service: serviceOptionShape,
  }),
  z.object({ kind: z.literal("rebook"), shipmentId: id }),
  z.object({ kind: z.literal("address"), addressId: id }),
]);

const CLIENT_SUMMARY = {
  id: true,
  companyName: true,
  contactName: true,
  email: true,
  phone: true,
  companyKind: true,
  addressLine1: true,
  city: true,
  country: true,
  postalCode: true,
  state: true,
} as const;

const SEED_ADDRESS = {
  label: true,
  contactName: true,
  companyName: true,
  contactPhone: true,
  contactEmail: true,
  line1: true,
  line2: true,
  city: true,
  state: true,
  postalCode: true,
  country: true,
} as const;

function selfOf(org: {
  companyName: string | null;
  contactName: string | null;
  email: string | null;
  phone: string | null;
  addressLine1: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  postalCode: string | null;
}): BookingOrgContext["self"] {
  return {
    companyName: org.companyName,
    contactName: org.contactName,
    email: org.email,
    phone: org.phone,
    addressLine1: org.addressLine1,
    city: org.city,
    state: org.state,
    country: org.country,
    postalCode: org.postalCode,
  };
}

/** Number columns arrive as Prisma Decimals; the form wants plain numbers. */
const num = (v: unknown) => Number(v ?? 0);

export async function startBookingFromSeed(
  input: BookingSeedInput,
  options: { replace?: boolean } = {},
): Promise<ActionResult<StartBookingResult>> {
  return Sentry.withScope(async (scope) => {
    scope.setTag("action", "startBookingFromSeed");
    const parsed = seedSchema.safeParse(input);
    if (!parsed.success) return fail("This booking could not be started. Please try again.");
    const seed = parsed.data;
    scope.setTag("seed", seed.kind);

    try {
      const { org, userId } = await resolveOrgContext();
      const self = selfOf(org);

      let data: Partial<BookingFormData>;
      if (seed.kind === "rate") {
        data = formDataFromRate(seed, self);
      } else if (seed.kind === "rebook") {
        const shipment = await prisma.shipment.findFirst({
          where: { id: seed.shipmentId, orgId: org.id },
          select: {
            shipmentNumber: true,
            mode: true,
            shipmentType: true,
            pickupIncluded: true,
            codEnabled: true,
            currency: true,
            client: { select: CLIENT_SUMMARY },
            pickupAddress: { select: SEED_ADDRESS },
            deliveryAddress: { select: SEED_ADDRESS },
            billingAddress: { select: SEED_ADDRESS },
            packages: {
              orderBy: { createdAt: "asc" },
              select: {
                quantity: true,
                lengthCm: true,
                widthCm: true,
                heightCm: true,
                weightKg: true,
                contents: {
                  orderBy: { createdAt: "asc" },
                  select: { description: true, hsCode: true, quantity: true, unitValue: true },
                },
              },
            },
          },
        });
        if (!shipment) return fail("That shipment was not found.");
        data = formDataFromShipment({
          shipmentNumber: shipment.shipmentNumber,
          mode: shipment.mode,
          shipmentType: shipment.shipmentType,
          pickupIncluded: shipment.pickupIncluded,
          codEnabled: shipment.codEnabled,
          currency: shipment.currency,
          client: (shipment.client as ClientSummary | null) ?? null,
          pickupAddress: shipment.pickupAddress as SeedAddress,
          deliveryAddress: shipment.deliveryAddress as SeedAddress,
          billingAddress: (shipment.billingAddress as SeedAddress | null) ?? null,
          packages: shipment.packages.map((p) => ({
            quantity: p.quantity,
            lengthCm: num(p.lengthCm),
            widthCm: num(p.widthCm),
            heightCm: num(p.heightCm),
            weightKg: num(p.weightKg),
            contents: p.contents.map((c) => ({
              description: c.description,
              hsCode: c.hsCode,
              quantity: c.quantity,
              unitValue: num(c.unitValue),
            })),
          })),
        });
      } else {
        const address = await prisma.address.findFirst({
          where: {
            id: seed.addressId,
            deletedAt: null,
            OR: [{ orgId: org.id }, { client: { orgId: org.id, deletedAt: null } }],
          },
          select: { ...SEED_ADDRESS, client: { select: CLIENT_SUMMARY } },
        });
        if (!address) return fail("That address was not found.");
        const { client, ...rest } = address;
        data = formDataFromAddress(rest as SeedAddress, self, (client as ClientSummary | null) ?? null);
      }

      const existing = await prisma.bookingDraft.findFirst({
        where: { orgId: org.id, userId },
        orderBy: { updatedAt: "desc" },
        select: { id: true, data: true },
      });
      if (existing && !options.replace) {
        return ok({ started: false as const, conflict: { label: draftLabel(existing.data) } });
      }

      const json = data as unknown as Prisma.InputJsonValue;
      if (existing) {
        // One draft per user: replace it, and drop any strays beside it.
        await prisma.$transaction([
          prisma.bookingDraft.deleteMany({ where: { orgId: org.id, userId, id: { not: existing.id } } }),
          prisma.bookingDraft.update({
            where: { id: existing.id },
            data: { currentStep: SEED_START_STEP, data: json },
          }),
        ]);
      } else {
        await prisma.bookingDraft.create({
          data: { orgId: org.id, userId, currentStep: SEED_START_STEP, data: json },
        });
      }
      return ok({ started: true as const });
    } catch (err) {
      console.error("[startBookingFromSeed] failed:", err);
      Sentry.captureException(err);
      return fail("This booking could not be started. Please try again.");
    }
  });
}
