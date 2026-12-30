import { BrandLockup } from "@/components/brand/BrandLockup";

/**
 * The receiver's page has no app shell: they have no account. Always the new
 * look, since this page has no older version to keep.
 */
export function PublicTrackFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="theme-v2 min-h-svh bg-canvas">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex h-16 max-w-3xl items-center px-4 sm:px-6">
          <BrandLockup />
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6">{children}</main>
      <footer className="mx-auto max-w-3xl px-4 pb-10 text-meta text-muted-foreground sm:px-6">
        Arena Cargo and Logistics India Private Limited
      </footer>
    </div>
  );
}

export function PublicTrackHeading() {
  return (
    <header className="mb-6 space-y-1">
      <h1 className="text-title text-foreground">Shipment tracking</h1>
      <p className="text-body text-muted-foreground">
        Updates appear here as the carrier scans the parcel. Reload for the latest.
      </p>
    </header>
  );
}
