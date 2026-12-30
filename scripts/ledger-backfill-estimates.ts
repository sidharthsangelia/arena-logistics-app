/**
 * ONE-OFF BACKFILL for the admin ledger. Safe to re-run: it only fills rows
 * that are still empty.
 *
 * Writes Shipment.estimatedVendorCost (and estimatedFirstMileCost for door
 * pickup) on every shipment booked since 1 April 2026 that has none, using the
 * same maths the booking now runs (lib/ledger/money.ts): the quoted price with
 * our markup divided back out, then GST taken off. Exact while markup is Mode A
 * (lib/pricing/markup.ts), which it has always been.
 *
 * The ledger already falls back to this formula for empty rows, so this changes
 * no figure on screen. It freezes the numbers, so they stay right even if the
 * markup method changes later.
 *
 * Dry run by default; add --write to save:
 *   npx tsx scripts/ledger-backfill-estimates.ts
 *   npx tsx scripts/ledger-backfill-estimates.ts --write
 */

import { prisma } from "../utils/db";
import { taxTreatmentFor } from "../lib/invoices/tax/config";
import { estimateVendorCostExGst } from "../lib/ledger/money";
import { LEDGER_HISTORY_START, istMonthStart } from "../lib/ledger/dates";

const WRITE = process.argv.includes("--write");

async function main() {
  const since = istMonthStart(LEDGER_HISTORY_START);
  const rows = await prisma.shipment.findMany({
    where: { bookedAt: { gte: since }, estimatedVendorCost: null },
    select: {
      id: true,
      shipmentNumber: true,
      mode: true,
      quotedTotal: true,
      firstMileCharge: true,
      pickupIncluded: true,
      markupPercentApplied: true,
    },
  });

  let ready = 0;
  let noMarkup = 0;
  const updates: { id: string; main: number; fm: number | null }[] = [];
  for (const s of rows) {
    const rate = taxTreatmentFor(s.mode).ratePercent;
    const markup = s.markupPercentApplied?.toNumber() ?? null;
    const main = estimateVendorCostExGst(s.quotedTotal?.toNumber() ?? 0, markup, rate);
    if (main == null) {
      noMarkup += 1;
      continue;
    }
    const fmCharge = s.pickupIncluded ? (s.firstMileCharge?.toNumber() ?? 0) : 0;
    const fm = fmCharge > 0 ? estimateVendorCostExGst(fmCharge, markup, rate) : null;
    updates.push({ id: s.id, main, fm });
    ready += 1;
  }

  console.log(`${rows.length} shipment(s) since ${since.toISOString()} have no estimate.`);
  console.log(`  ${ready} can be filled, ${noMarkup} have no markup on record and stay empty.`);

  if (!WRITE) {
    console.log("Dry run. Add --write to save.");
    return;
  }

  let done = 0;
  for (let i = 0; i < updates.length; i += 50) {
    const batch = updates.slice(i, i + 50);
    await prisma.$transaction(
      batch.map((u) =>
        prisma.shipment.update({
          where: { id: u.id },
          data: { estimatedVendorCost: u.main.toFixed(2), estimatedFirstMileCost: u.fm == null ? null : u.fm.toFixed(2) },
        }),
      ),
    );
    done += batch.length;
    console.log(`  saved ${done}/${updates.length}`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
