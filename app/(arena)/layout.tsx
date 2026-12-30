import { AppSidebar } from "@/components/dashboard/AppSideBar";
import { DashboardBreadcrumb } from "@/components/dashboard/DashboardBreadcrumb";
import { Separator } from "@/components/ui/separator";
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import { uiV2Class, uiV2Enabled } from "@/lib/ui/themeFlag";
import { UiV2Marker } from "@/components/ui/ui-v2-marker";
import { Suspense } from "react";
import { getArenaAuth } from "@/utils/arena-auth";
import { canSeeLedger } from "@/lib/ledger/access.server";
import { HeaderBell } from "@/components/notifications/HeaderBell";
import { NotificationBellSkeleton } from "@/components/notifications/NotificationBell";
import { HelpHeaderControls } from "@/components/help/HelpHeaderControls";
import { getLatestVersionFor } from "@/lib/help/registry";

const ARENA_ORG_ID = process.env.ARENA_ORG_ID!;

 

export default async function ArenaDashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { userId, orgId } = await auth();

  if (!userId) redirect("/sign-in");
  if (orgId !== ARENA_ORG_ID) redirect("/");

  // Drives which nav items render. Money routes are admin-only, and the check is
  // repeated on the pages and actions themselves rather than trusted from here.
  const { isArenaAdmin } = await getArenaAuth();
  // Admin and on the ledger allowlist. No cookie read: the PIN is the page's job.
  const ledgerVisible = await canSeeLedger();

  // console.log("ARENA LAYOUT CHECK:", {
  //   userId,
  //   orgId,
  //   ARENA_ORG_ID: process.env.ARENA_ORG_ID,
  // });
  return (
    // theme-v2 switches on the redesigned look (lib/ui/themeFlag.ts).
    <main className={uiV2Class()}>
      <UiV2Marker enabled={uiV2Enabled()} />
      <SidebarProvider>
       <AppSidebar
          variant="arena"
          basePath="/arena-dashboard"
          isArenaAdmin={isArenaAdmin}
          canSeeLedger={ledgerVisible}
          latestHelpVersion={getLatestVersionFor(
            isArenaAdmin ? "arena-admin" : "arena-ops",
          )}
        />

        {/* min-w-0: a flex item will not shrink below its content by default, so a
            wide table used to stretch this pane past the viewport and the whole
            page scrolled sideways. With it, wide content scrolls inside its own
            container (tables already have one) and the page stays put. */}
        <SidebarInset className="min-w-0">
          {/* Top header bar */}
          <header className="flex h-14 shrink-0 items-center gap-2 border-b bg-card px-4">
            <SidebarTrigger className="-ml-1" />
            <Separator orientation="vertical" className="mr-2 h-4 data-vertical:self-center" />
            {/* min-w-0 lets a deep breadcrumb trail shrink rather than push the
                bell off the right edge of the header. */}
            <div className="min-w-0 flex-1 overflow-hidden">
              <DashboardBreadcrumb variant="arena" basePath="/arena-dashboard" />
            </div>

            {/* Suspended so the inbox query never holds up the dashboard shell. */}
            <div className="flex shrink-0 items-center gap-1">
              <HelpHeaderControls
                variant="arena"
                basePath="/arena-dashboard"
                isArenaAdmin={isArenaAdmin}
                canSeeLedger={ledgerVisible}
              />
              <Suspense fallback={<NotificationBellSkeleton />}>
                <HeaderBell />
              </Suspense>
            </div>
          </header>

          {/* Page content */}
          <div className="flex-1 overflow-auto bg-canvas">{children}</div>
        </SidebarInset>
      </SidebarProvider>
    </main>
  );
}
