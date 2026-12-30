"use client";

/**
 * The ledger sections, as tabs across the top of every /arena-dashboard/ledger
 * page. Rendered by the section layout so it stays put while a page loads.
 */

import Link from "next/link";
import { usePathname } from "next/navigation";

import { cn } from "@/lib/utils";
import { LEDGER_BASE_PATH } from "@/lib/ledger/config";

const TABS = [
  { href: LEDGER_BASE_PATH, label: "Overview", exact: true },
  { href: `${LEDGER_BASE_PATH}/inbox`, label: "Inbox" },
  { href: `${LEDGER_BASE_PATH}/shipments`, label: "Shipments" },
  { href: `${LEDGER_BASE_PATH}/customers`, label: "Customers" },
  { href: `${LEDGER_BASE_PATH}/vendors`, label: "Vendors" },
  { href: `${LEDGER_BASE_PATH}/bills`, label: "Vendor bills" },
  { href: `${LEDGER_BASE_PATH}/bank`, label: "Bank" },
  { href: `${LEDGER_BASE_PATH}/reports`, label: "Reports" },
];

export function LedgerNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Ledger sections" className="-mx-1 flex gap-1 overflow-x-auto border-b px-1">
      {TABS.map((t) => {
        const active = t.exact ? pathname === t.href : pathname.startsWith(t.href);
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "-mb-px shrink-0 border-b-2 px-3 py-2 text-sm font-medium transition-colors",
              active
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
