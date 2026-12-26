// components/kyc/UploadZone.tsx
"use client";

import { useState } from "react";
import { useUploadThing } from "@/utils/uploadthing";
import { Upload, X, FileCheck2, AlertCircle, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { FileMeta } from "@/types/booking.types";
import type { Party } from "@/types/booking";
import { saveKycDocAction } from "@/actions/book/kyc";
import type { KycDocConfig } from "@/lib/booking/kyc";
import { kycNumberSpecForDocType } from "@/lib/kyc/idNumbers";
import { DocNumberField, docNumberReady } from "@/components/kyc/DocNumberField";

export function UploadZone({
  config,
  party,
  value,
  onDone,
  onClear,
  error,
}: {
  config: KycDocConfig;
  party: Party;
  value: FileMeta | null;
  onDone: (meta: FileMeta) => void;
  onClear: () => void;
  error?: string;
}) {
  const [uploading, setUploading] = useState(false);
  const [uploadErr, setUploadErr] = useState<string | null>(null);
  const inputId = `upload-${config.key}`;
  // PAN, Aadhaar and GST must be uploaded with their number.
  const numberSpec = kycNumberSpecForDocType(config.docType);
  const [docNumber, setDocNumber] = useState("");
  const numberReady = docNumberReady(numberSpec, docNumber);

  const { startUpload } = useUploadThing("bookingDocument", {
    onClientUploadComplete: async (res) => {
      const file = res?.[0];
      if (!file) {
        setUploadErr("Upload completed but no file data returned.");
        setUploading(false);
        return;
      }
      const meta: FileMeta = {
        fileUrl: file.ufsUrl ?? file.url,
        fileKey: file.key,
        fileName: file.name,
        fileSize: file.size,
        mimeType: file.type ?? "application/octet-stream",
      };
      const saveResult = await saveKycDocAction(party, {
        key: config.key,
        label: config.label,
        ...meta,
        docNumber: numberSpec ? docNumber : undefined,
      });
      if (!saveResult.success) {
        setUploadErr(saveResult.message);
        toast.error(`${config.label} not saved`, { description: saveResult.message });
        setUploading(false);
        return;
      }
      setDocNumber("");
      onDone(meta);
      toast.success(`${config.label} saved`, { description: "We reuse it on your next bookings." });
      setUploading(false);
    },
    onUploadError: (err) => {
      setUploadErr(err.message ?? "Upload failed. Please try again.");
      toast.error(`${config.label} not uploaded`, { description: err.message });
      setUploading(false);
    },
  });

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadErr(null);
    setUploading(true);
    await startUpload([file]);
    e.target.value = "";
  };

  if (value) {
    return (
      <div className="flex items-center gap-3 rounded-lg border border-green-200 bg-green-50 px-4 py-3 dark:border-green-900 dark:bg-green-950/40">
        <FileCheck2 className="h-5 w-5 shrink-0 text-green-600 dark:text-green-400" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-green-900 dark:text-green-200">{value.fileName}</p>
        </div>
        <Button type="button" variant="ghost" size="icon" className="h-7 w-7 text-green-700 hover:text-destructive dark:text-green-400" onClick={onClear}>
          <X className="h-4 w-4" />
        </Button>
      </div>
    );
  }

  const displayError = error ?? uploadErr;
  const zoneDisabled = uploading || !numberReady;

  return (
    <div className="space-y-1.5">
      {numberSpec && (
        <div className="pb-1.5">
          <DocNumberField
            spec={numberSpec}
            value={docNumber}
            onChange={setDocNumber}
            disabled={uploading}
          />
        </div>
      )}
      <label
        htmlFor={inputId}
        className={cn(
          "flex flex-col items-center gap-2 rounded-lg border-2 border-dashed px-4 py-6 transition-colors",
          uploading
            ? "border-primary/40 bg-primary/5"
            : !numberReady
              ? "cursor-not-allowed border-border opacity-60"
              : "cursor-pointer border-border hover:border-primary/50 hover:bg-muted/40",
          displayError && "border-destructive/60 bg-destructive/5",
        )}
      >
        {uploading ? <Loader2 className="h-6 w-6 animate-spin text-primary" /> : <Upload className="h-6 w-6 text-muted-foreground" />}
        <span className="text-sm text-muted-foreground">{uploading
            ? "Uploading…"
            : !numberReady && numberSpec
              ? `Enter the ${numberSpec.label} first`
              : "Click to upload or drag & drop"}</span>
        <span className="text-xs text-muted-foreground">PDF, JPG, PNG · Max 16 MB</span>
        <input id={inputId} type="file" accept="image/*,.pdf" className="hidden" disabled={zoneDisabled} onChange={handleFile} />
      </label>
      {displayError && (
        <p className="flex items-center gap-1.5 text-xs text-destructive" aria-live="polite">
          <AlertCircle className="h-3.5 w-3.5" />
          {displayError}
        </p>
      )}
    </div>
  );
}