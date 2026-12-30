/**
 * The ledger overview layout, shared by page.tsx (sections streaming in) and
 * loading.tsx (every section as its skeleton), so the two cannot drift apart
 * and nothing shifts when data arrives.
 */

import { Suspense } from "react";

import {
  BankKpis,
  BankKpisSkeleton,
  LineCard,
  LineTable,
  LineTableSkeleton,
  LossCard,
  LossList,
  LossListSkeleton,
  MarginKpis,
  MarginKpisSkeleton,
  MoneyKpis,
  MoneyKpisSkeleton,
  Trend,
  TrendCard,
  TrendSkeleton,
  VendorKpis,
  VendorKpisSkeleton,
} from "./OverviewSections";

function SectionHeading({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="mb-3">
      <h2 className="text-base font-semibold">{title}</h2>
      <p className="text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}

export function OverviewLayout({ skeleton = false }: { skeleton?: boolean }) {
  const s = (node: React.ReactNode, fallback: React.ReactNode) =>
    skeleton ? fallback : <Suspense fallback={fallback}>{node}</Suspense>;

  return (
    <div className="space-y-8">
      <section>
        <SectionHeading
          title="Are we making money?"
          hint="Revenue minus vendor cost, both without GST. Cost is the vendor's bill where one is matched, and the booking-time vendor price until then."
        />
        {s(<MarginKpis />, <MarginKpisSkeleton />)}
      </section>

      <section>
        <SectionHeading title="Money with customers" hint="Owed to us today, and prepaid money we hold." />
        {s(<MoneyKpis />, <MoneyKpisSkeleton />)}
      </section>

      <section>
        <SectionHeading title="Money with vendors" hint="What we owe on credit, what sits in prepaid wallets, and what waits for a decision." />
        {s(<VendorKpis />, <VendorKpisSkeleton />)}
      </section>

      <section>
        <SectionHeading title="Bank and cash" hint="Balances from statements, cash in hand, and money still on its way in or owed out." />
        {s(<BankKpis />, <BankKpisSkeleton />)}
      </section>

      <TrendCard>{s(<Trend />, <TrendSkeleton />)}</TrendCard>

      <div className="grid gap-6 lg:grid-cols-2">
        <LossCard>{s(<LossList />, <LossListSkeleton />)}</LossCard>
        <LineCard>{s(<LineTable />, <LineTableSkeleton />)}</LineCard>
      </div>
    </div>
  );
}
