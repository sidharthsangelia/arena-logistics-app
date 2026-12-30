import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";

import { prisma } from "@/utils/db";
import { LedgerGate } from "@/components/ledger/LedgerGate";
import { VendorDetailView } from "@/components/ledger/vendors/VendorDetailView";
import { requireLedgerAccess } from "@/lib/ledger/access.server";
import { LEDGER_BASE_PATH } from "@/lib/ledger/config";

export const metadata = { title: "Ledger: vendor" };

export default async function LedgerVendorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <LedgerGate>
      <VendorPage id={id} />
    </LedgerGate>
  );
}

/** The name and mode are one cheap read, so the heading never waits on figures. */
async function VendorPage({ id }: { id: string }) {
  await requireLedgerAccess();
  const v = await prisma.vendor.findUnique({ where: { id }, select: { legalName: true, tradeName: true, paymentMode: true } });
  if (!v) notFound();
  return (
    <div className="space-y-4">
      <Link href={`${LEDGER_BASE_PATH}/vendors`} className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> All vendors
      </Link>
      <h2 className="text-xl font-semibold">{v.tradeName || v.legalName}</h2>
      <VendorDetailView id={id} prepaid={v.paymentMode === "PREPAID"} />
    </div>
  );
}
