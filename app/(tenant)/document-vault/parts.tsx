import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * The vault page's fixed frame, shared by page.tsx and loading.tsx so the route
 * fallback and the streamed page are the same markup: the heading and the "My
 * documents" card render for real in both, and only what reads the org waits.
 */

export function VaultPageFrame({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto max-w-5xl space-y-10 px-6 py-8 v2:space-y-8">{children}</div>;
}

export function VaultHeading({ subtitle }: { subtitle: React.ReactNode }) {
  return (
    <div>
      <h1 className="text-2xl font-bold tracking-tight v2:text-title">Document Vault</h1>
      {subtitle}
    </div>
  );
}

/** The subtitle reads differently for Business Associates, so it waits on the org. */
export function VaultSubtitleSkeleton() {
  return (
    <div className="mt-1 flex h-5 items-center v2:h-[1.3125rem]">
      <Skeleton className="h-3.5 w-80 max-w-full" />
    </div>
  );
}

export function MyDocumentsCard({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Card className="v2:hidden">
        <CardHeader>
          <CardTitle className="text-base">My documents</CardTitle>
        </CardHeader>
        <CardContent>{children}</CardContent>
      </Card>
      {/* New look: no card around cards; the documents sit on the page. */}
      <section className="hidden space-y-4 v2:block">
        <h2 className="text-lead text-foreground">My documents</h2>
        {children}
      </section>
    </>
  );
}
