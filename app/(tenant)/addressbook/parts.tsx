import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { AddressListV2Skeleton } from "@/components/address/AddressBookManager";

/**
 * The address book's static heading and its loading shape, shared by page.tsx
 * (Suspense fallback) and loading.tsx so the heading is real in both and never
 * moves when the list lands.
 */

export const ADDRESS_BOOK_PAGE = "mx-auto w-full max-w-4xl px-4 py-6 sm:px-6 v2:max-w-5xl v2:py-8";

export function AddressBookHeading() {
  return (
    <header className="mb-6">
      <h1 className="text-xl font-semibold tracking-tight v2:text-title">Address book</h1>
      <p className="mt-1 text-sm text-muted-foreground v2:text-body">
        Save the places you ship from and to. Then fill any booking in one tap
        instead of typing the same details again.
      </p>
    </header>
  );
}

/** Toolbar (filters, search, add), then the saved addresses. */
export function AddressBookSkeleton() {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Skeleton className="h-7 w-72 rounded-full" />
        <div className="flex items-center gap-2">
          <Skeleton className="h-8 w-56 v2:h-9" />
          <Skeleton className="h-8 w-32 rounded-md v2:h-9" />
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 v2:hidden">
        {Array.from({ length: 4 }).map((_, i) => (
          <Card key={i}>
            <CardContent className="space-y-2 p-4">
              <div className="flex items-center justify-between">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-4 w-4 rounded" />
              </div>
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-3 w-3/4" />
            </CardContent>
          </Card>
        ))}
      </div>
      <AddressListV2Skeleton />
    </div>
  );
}
