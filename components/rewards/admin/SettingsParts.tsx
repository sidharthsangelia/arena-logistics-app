// components/rewards/admin/SettingsParts.tsx
//
// The fixed parts of the rewards settings page: the header, the published
// versions list, and skeletons of the same shape for loading.tsx and the
// page's Suspense boundary.

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export interface ConfigVersionRow {
  version: number;
  note: string | null;
  publishedByName: string | null;
  publishedAt: string;
}

export function SettingsHeader({ liveVersion, tiersOn }: { liveVersion: string | null; tiersOn: boolean | null }) {
  return (
    <div className="mb-6">
      <h1 className="text-2xl font-bold tracking-tight v2:text-title v2:font-semibold v2:tracking-[-0.015em]">Rewards settings</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Change the program&apos;s numbers, try them against the last months of bookings, then publish them as a new version.
        Every booking records the version it used.
      </p>
      <div className="mt-2 flex h-5 items-center gap-3 text-xs">
        <span className="text-muted-foreground">Live version:</span>
        {liveVersion === null ? <Skeleton className="h-3.5 w-14" /> : <span className="font-mono">{liveVersion}</span>}
        {tiersOn === false && (
          <span className="text-amber-700 dark:text-amber-400">
            Tiers are switched off in this deployment (REWARDS_TIERS_ENABLED). Everyone earns the rate without tiers.
          </span>
        )}
      </div>
    </div>
  );
}

function when(iso: string) {
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(new Date(iso));
}

const HEADS = ["Version", "Published", "By", "Note"];

function HistoryShell({ children }: { children: React.ReactNode }) {
  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle className="text-base">Published versions</CardTitle>
        <CardDescription>Newest first. Until the first publish, the defaults written in code apply.</CardDescription>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              {HEADS.map((h) => (
                <TableHead key={h}>{h}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>{children}</TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

export function VersionHistory({ rows }: { rows: ConfigVersionRow[] }) {
  return (
    <HistoryShell>
      {rows.length === 0 && (
        <TableRow>
          <TableCell colSpan={HEADS.length} className="py-8 text-center text-sm text-muted-foreground">
            Nothing published yet. The code defaults are live.
          </TableCell>
        </TableRow>
      )}
      {rows.map((r) => (
        <TableRow key={r.version}>
          <TableCell className="font-mono">db-{r.version}</TableCell>
          <TableCell className="whitespace-nowrap text-sm">{when(r.publishedAt)}</TableCell>
          <TableCell className="text-sm">{r.publishedByName ?? "Unknown"}</TableCell>
          <TableCell className="text-sm text-muted-foreground">{r.note || "No note"}</TableCell>
        </TableRow>
      ))}
    </HistoryShell>
  );
}

export function VersionHistorySkeleton() {
  return (
    <HistoryShell>
      {Array.from({ length: 3 }).map((_, i) => (
        <TableRow key={i}>
          <TableCell>
            <div className="flex h-5 items-center">
              <Skeleton className="h-3.5 w-10" />
            </div>
          </TableCell>
          <TableCell>
            <Skeleton className="h-3.5 w-32" />
          </TableCell>
          <TableCell>
            <Skeleton className="h-3.5 w-24" />
          </TableCell>
          <TableCell>
            <Skeleton className="h-3.5 w-48" />
          </TableCell>
        </TableRow>
      ))}
    </HistoryShell>
  );
}

const SKELETON_CARDS = [
  { title: "Earning", description: "How points are worked out on every booking (section 6).", fields: 6 },
  { title: "Tiers", description: "Score bands, the rate each earns and how long its points last.", fields: 0 },
  { title: "Loyalty score", description: "How the monthly score is put together.", fields: 6 },
  { title: "Using points", description: "Per mode, at checkout (section 8).", fields: 7 },
];

/** The first cards of the editor, for loading.tsx. Titles are real; only the inputs wait. */
export function SettingsEditorSkeleton() {
  return (
    <div className="space-y-6">
      {SKELETON_CARDS.map((c) => (
        <Card key={c.title}>
          <CardHeader>
            <CardTitle className="text-base">{c.title}</CardTitle>
            <CardDescription>{c.description}</CardDescription>
          </CardHeader>
          <CardContent className={c.fields ? "grid gap-5 sm:grid-cols-2 lg:grid-cols-3" : "space-y-3"}>
            {c.fields
              ? Array.from({ length: c.fields }).map((_, i) => (
                  <div key={i} className="space-y-1.5">
                    <Skeleton className="h-3.5 w-40" />
                    <Skeleton className="h-9 w-full" />
                    <Skeleton className="h-3 w-24" />
                  </div>
                ))
              : Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-9 w-full" />)}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
