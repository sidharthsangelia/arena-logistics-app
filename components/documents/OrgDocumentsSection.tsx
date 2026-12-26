"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ChevronDown, ShieldCheck, FileText } from "lucide-react";

import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { UploadZone } from "@/components/kyc/UploadZone";
import { getKycDocs, type PartyKycDoc } from "@/actions/book/kyc";
import {
  BASELINE_KYC_CONFIGS,
  EXPORT_KYC_CONFIGS,
  requiredForLabel,
  type KycDocConfig,
} from "@/lib/booking/kyc";

/**
 * OrgDocumentsSection — the org's OWN identity + export documents, shared by
 * Profile Settings and the Document Vault so both write to the same KycDocument
 * store (same query key → edits in one surface show in the other).
 *
 * Baseline docs (PAN + Aadhaar) are always visible. The commercial / CSB-V
 * extras (GST, IEC, LUT, Company PAN) live in a collapsed section so a
 * first-time individual shipper isn't confronted with a wall of paperwork.
 */
export function OrgDocumentsSection({
  orgId,
  initialDocs,
  defaultExportOpen = false,
  pending = false,
}: {
  orgId: string;
  initialDocs: PartyKycDoc[];
  /** Force the commercial section open (e.g. when the org ships commercially). */
  defaultExportOpen?: boolean;
  /**
   * The org's docs have not arrived yet. Everything that is the same for every
   * org (headings, each document's name and hint, the upload boxes) renders for
   * real; only what depends on the docs (the "On file" marks and the added
   * count) is a skeleton. The whole section is inert meanwhile. Use
   * OrgDocumentsSectionSkeleton rather than passing this directly.
   */
  pending?: boolean;
}) {
  const party = { partyType: "ORG" as const, orgId };
  const qc = useQueryClient();

  const { data: docs = initialDocs } = useQuery({
    queryKey: ["org-kyc-docs", orgId],
    queryFn: async () => {
      const result = await getKycDocs(party);
      return result.success ? result.docs : [];
    },
    initialData: initialDocs,
    staleTime: 30_000,
    enabled: !pending,
  });

  const byKey = Object.fromEntries(docs.map((d) => [d.key, d])) as Partial<
    Record<string, PartyKycDoc>
  >;
  const invalidate = () =>
    qc.invalidateQueries({ queryKey: ["org-kyc-docs", orgId] });

  const exportOnFile = EXPORT_KYC_CONFIGS.filter((c) => byKey[c.key]).length;
  const [exportOpen, setExportOpen] = useState(
    defaultExportOpen || exportOnFile > 0,
  );

  return (
    <div className="space-y-6" inert={pending} aria-busy={pending || undefined}>
      {/* ── Baseline identity documents ── */}
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-muted-foreground" />
          <h3 className="text-sm font-semibold v2:text-heading">Identity documents</h3>
          <span className="text-xs text-muted-foreground v2:text-meta">
            Reused on every booking
          </span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {BASELINE_KYC_CONFIGS.map((config) => (
            <DocCard
              key={config.key}
              config={config}
              existing={byKey[config.key]}
              party={party}
              onChanged={invalidate}
              pending={pending}
            />
          ))}
        </div>
      </div>

      {/* ── Commercial / CSB-V export documents (collapsible) ── */}
      <Collapsible
        open={exportOpen}
        onOpenChange={setExportOpen}
        className="rounded-lg border v2:rounded-xl v2:border-0 v2:bg-card v2:shadow-raised v2:ring-1 v2:ring-border"
      >
        <CollapsibleTrigger className="flex w-full items-center gap-3 px-4 py-3 text-left">
          <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium v2:text-heading">Commercial &amp; export documents</p>
            <p className="text-xs text-muted-foreground v2:text-meta">
              Only needed for CSB-V or commercial shipments. Add these if you
              export commercially.
            </p>
          </div>
          {pending ? (
            <span className="flex h-4 shrink-0 items-center">
              <Skeleton className="h-3 w-16" />
            </span>
          ) : (
            <span className="shrink-0 text-xs text-muted-foreground v2:text-meta tabular-nums">
              {exportOnFile} of {EXPORT_KYC_CONFIGS.length} added
            </span>
          )}
          <ChevronDown
            className={cn(
              "h-4 w-4 shrink-0 text-muted-foreground transition-transform",
              exportOpen && "rotate-180",
            )}
          />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="grid gap-3 border-t p-4 sm:grid-cols-2 v2:border-border">
            {EXPORT_KYC_CONFIGS.map((config) => (
              <DocCard
                key={config.key}
                config={config}
                existing={byKey[config.key]}
                party={party}
                onChanged={invalidate}
                showRequiredFor
                pending={pending}
              />
            ))}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}

function DocCard({
  config,
  existing,
  party,
  onChanged,
  showRequiredFor = false,
  pending = false,
}: {
  config: KycDocConfig;
  existing: PartyKycDoc | undefined;
  party: { partyType: "ORG"; orgId: string };
  onChanged: () => void;
  showRequiredFor?: boolean;
  pending?: boolean;
}) {
  return (
    <div className="space-y-3 rounded-lg border p-4 v2:rounded-xl v2:border-0 v2:bg-card v2:shadow-raised v2:ring-1 v2:ring-border">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-medium v2:text-label">{config.label}</p>
            {showRequiredFor && (
              <Badge variant="secondary" className="text-[10px] font-normal v2:text-meta">
                For {requiredForLabel(config)}
              </Badge>
            )}
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground v2:text-meta">{config.hint}</p>
        </div>
        {pending && <Skeleton className="h-5 w-16 shrink-0 rounded-full" />}
        {existing && (
          <span className="flex shrink-0 items-center gap-1 rounded-full bg-green-100 px-2 py-0.5 text-[11px] font-medium text-green-700 v2:bg-tone-success/10 v2:text-meta v2:text-tone-success-foreground">
            <CheckCircle2 className="h-3 w-3" />
            On file
          </span>
        )}
        {/* New look: say plainly that an identity document is still missing.
            Export ones are optional, so they get no flag. */}
        {!pending && !existing && !showRequiredFor && (
          <span className="hidden shrink-0 items-center gap-1.5 text-meta font-semibold text-tone-warning-foreground v2:flex">
            <span aria-hidden className="size-1.5 rounded-full bg-tone-warning" />
            Needed
          </span>
        )}
      </div>
      <UploadZone
        config={config}
        party={party}
        value={null}
        onDone={onChanged}
        onClear={onChanged}
      />
      {existing && (
        <p className="truncate text-xs text-muted-foreground v2:text-meta">
          Currently on file: {existing.fileName}
          {existing.docNumber && (
            <span className="font-mono"> · {existing.docNumber}</span>
          )}
        </p>
      )}
    </div>
  );
}

/**
 * "My documents" before the org's docs arrive: the real section, inert, with
 * skeletons only where the org's own docs would show. Same component, so the
 * cards, upload boxes and the collapsed commercial bar sit exactly where the
 * loaded section will put them.
 */
export function OrgDocumentsSectionSkeleton() {
  return <OrgDocumentsSection orgId="" initialDocs={[]} pending />;
}
