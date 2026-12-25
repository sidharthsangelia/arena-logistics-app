"use client";

/**
 * Upload a vendor's monthly sheet. Posts to /api/invoices/imports (a route
 * handler, because the file is bigger than a server action accepts) and opens
 * the review screen for the new import.
 */

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FileSpreadsheet, Loader2, Upload } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";

const AUTO = "auto";

export function ImportUploadCard({
  profiles,
}: {
  profiles: Array<{ id: string; name: string }>;
}) {
  const router = useRouter();
  const input = React.useRef<HTMLInputElement>(null);
  const [file, setFile] = React.useState<File | null>(null);
  const [profileId, setProfileId] = React.useState(AUTO);
  const [busy, setBusy] = React.useState(false);
  const [existing, setExisting] = React.useState<string | null>(null);

  async function upload() {
    if (!file) return;
    setBusy(true);
    setExisting(null);
    try {
      const body = new FormData();
      body.set("file", file);
      if (profileId !== AUTO) body.set("profileId", profileId);
      const res = await fetch("/api/invoices/imports", { method: "POST", body });
      const json = (await res.json().catch(() => ({}))) as {
        id?: string;
        rows?: number;
        profile?: string;
        error?: string;
        existingId?: string;
      };
      if (!res.ok || !json.id) {
        if (json.existingId) setExisting(json.existingId);
        toast.error(json.error ?? "The file could not be uploaded. Try again.");
        return;
      }
      toast.success(`Read ${json.rows} shipments from ${json.profile}'s sheet.`);
      router.push(`/arena-dashboard/invoices/imports/${json.id}`);
    } catch {
      toast.error("The upload did not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardContent className="flex flex-col gap-4 pt-6 sm:flex-row sm:items-end">
        <div className="min-w-0 flex-1 space-y-2">
          <Label htmlFor="import-file">Vendor sheet (.xlsx or .csv)</Label>
          <input
            ref={input}
            id="import-file"
            type="file"
            accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
            className="sr-only"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
          <Button
            type="button"
            variant="outline"
            className="w-full justify-start font-normal"
            onClick={() => input.current?.click()}
            disabled={busy}
          >
            <FileSpreadsheet className="mr-2 h-4 w-4 shrink-0" />
            <span className="truncate">{file ? file.name : "Choose a file"}</span>
          </Button>
        </div>

        <div className="space-y-2 sm:w-56">
          <Label>Vendor</Label>
          <Select value={profileId} onValueChange={setProfileId} disabled={busy}>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={AUTO}>Detect from the columns</SelectItem>
              {profiles.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <Button onClick={upload} disabled={!file || busy} className="sm:w-36">
          {busy ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <Upload className="mr-2 h-4 w-4" />
          )}
          {busy ? "Reading" : "Upload"}
        </Button>
      </CardContent>
      {existing ? (
        <CardContent className="-mt-2 text-sm">
          <Link
            href={`/arena-dashboard/invoices/imports/${existing}`}
            className="font-medium underline underline-offset-4"
          >
            Open the earlier import of this file
          </Link>
        </CardContent>
      ) : null}
    </Card>
  );
}

/** Same footprint as the card, so nothing moves when the vendor list arrives. */
export function ImportUploadCardSkeleton() {
  return (
    <Card>
      <CardContent className="flex flex-col gap-4 pt-6 sm:flex-row sm:items-end">
        <div className="min-w-0 flex-1 space-y-2">
          <Label>Vendor sheet (.xlsx or .csv)</Label>
          <Skeleton className="h-9 w-full" />
        </div>
        <div className="space-y-2 sm:w-56">
          <Label>Vendor</Label>
          <Skeleton className="h-9 w-full" />
        </div>
        <Skeleton className="h-9 sm:w-36" />
      </CardContent>
    </Card>
  );
}
