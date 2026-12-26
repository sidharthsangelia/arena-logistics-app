"use server";

/**
 * actions/book/kyc.ts — Booking wizard KYC vault fetch + save.
 *
 * Party-aware: reads from / writes to the KycDocument table for either the
 * ORG (shipping for itself) or a CLIENT (a BA booking on their behalf), via
 * the polymorphic orgId / clientId FKs. This mirrors the address-book routing
 * — a BA's client keeps their own reusable KYC vault, so the next booking for
 * that client auto-fetches their docs.
 *
 * The document type set is driven by the shared matrix in lib/booking/kyc.ts,
 * so what the vault stores/returns stays in lockstep with what the KYC step
 * asks for.
 */

import * as Sentry from "@sentry/nextjs";
import { revalidateTag, unstable_cache } from "next/cache";

import { prisma } from "@/utils/db";
import { getCurrentOrg, assertOrgOwnsClient } from "@/actions/book/getOrgs";
import { isUploadedFileUrl } from "@/lib/security/uploadUrl";
import { KycDocType, PartyType, type Prisma } from "@/generated/prisma";
import type { Party } from "@/types/booking";
import {
  KYC_DOC_KEYS,
  KYC_KEY_TO_DOC_TYPE,
  KYC_DOC_TYPE_TO_KEY,
  type KycDocKey,
} from "@/lib/booking/kyc";
import { isKycWaived } from "@/lib/booking/waiver";
import { parseGstin } from "@/lib/invoices/tax/gst";
import { partyColumnsForKycNumber, resolveKycNumber } from "@/lib/kyc/idNumbers";
import { encryptAadhaar } from "@/lib/kyc/aadhaarVault";
import { syncOrgProfileMetadata } from "@/utils/clerk/syncProfileMetadata";

// ---------------------------------------------------------------------------
// Party → { orgId, clientId } resolver (asserts ownership)
// ---------------------------------------------------------------------------

async function resolveParty(party: Party, currentOrgId: string) {
  if (party.partyType === "ORG") {
    if (party.orgId !== currentOrgId) throw new Error("Org mismatch.");
    return {
      orgId: currentOrgId as string | null,
      clientId: null as string | null,
    };
  }
  await assertOrgOwnsClient(currentOrgId, party.clientId);
  return {
    orgId: null as string | null,
    clientId: party.clientId as string | null,
  };
}

// ---------------------------------------------------------------------------
// Types — serialisable (no Dates, no class instances)
// ---------------------------------------------------------------------------

export interface PartyKycDoc {
  key: KycDocKey;
  fileUrl: string;
  fileKey: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  /** PAN, GSTIN or masked Aadhaar typed in with the upload. Null on older docs. */
  docNumber: string | null;
  verifiedAt: string | null; // ISO string
  uploadedAt: string; // ISO string
}

export type GetKycDocsResult =
  | { success: true; docs: PartyKycDoc[]; kycWaived: boolean }
  | { success: false; error: string; docs: []; kycWaived: false };

// ---------------------------------------------------------------------------
// Shared row fetch — no auth, callers have already resolved orgId/clientId
// ---------------------------------------------------------------------------

async function fetchKycDocsForParty(
  orgId: string | null,
  clientId: string | null,
  partyType: PartyType,
): Promise<PartyKycDoc[]> {
  const wantedTypes = KYC_DOC_KEYS.map((k) => KYC_KEY_TO_DOC_TYPE[k]);

  const rows = await prisma.kycDocument.findMany({
    where: { orgId, clientId, partyType, docType: { in: wantedTypes } },
    orderBy: { uploadedAt: "desc" }, // newest first → take the latest per type
    select: {
      docType: true,
      fileUrl: true,
      fileKey: true,
      fileName: true,
      fileSize: true,
      mimeType: true,
      docNumber: true,
      verifiedAt: true,
      uploadedAt: true,
    },
  });

  // One doc per key — take the first (newest) for each.
  const seen = new Set<KycDocKey>();
  const docs: PartyKycDoc[] = [];

  for (const row of rows) {
    const key = KYC_DOC_TYPE_TO_KEY[row.docType];
    if (!key || seen.has(key)) continue;
    seen.add(key);

    docs.push({
      key,
      fileUrl: row.fileUrl,
      fileKey: row.fileKey,
      fileName: row.fileName,
      fileSize: row.fileSize,
      mimeType: row.mimeType,
      docNumber: row.docNumber,
      verifiedAt: row.verifiedAt?.toISOString() ?? null,
      uploadedAt: row.uploadedAt.toISOString(),
    });
  }

  return docs;
}

// ---------------------------------------------------------------------------
// getKycDocs — called by KycStep on mount, for the relevant party
// ---------------------------------------------------------------------------

export async function getKycDocs(party: Party): Promise<GetKycDocsResult> {
  try {
    const org = await getCurrentOrg();
    const { orgId, clientId } = await resolveParty(party, org.id);
    const docType = party.partyType === "ORG" ? PartyType.ORG : PartyType.CLIENT;

    // resolveParty has already proved the caller owns this party, so the waiver
    // read rides along on the request the step was making anyway.
    //
    // A BOOLEAN, AND ONLY A BOOLEAN. The waiver row also holds the reason ops
    // typed and the name of the admin who granted it; neither belongs in a
    // customer's browser, and neither is fetched here. What the tenant learns
    // is exactly what the form has to know: fewer documents are required.
    // Nothing downstream trusts this value either — createShipment re-reads the
    // waiver from the database before it accepts the booking.
    const [docs, kycWaived] = await Promise.all([
      fetchKycDocsForParty(orgId, clientId, docType),
      isKycWaived(party),
    ]);

    return { success: true, docs, kycWaived };
  } catch (err) {
    console.error("[getKycDocs]", err);
    Sentry.captureException(err, { tags: { action: "getKycDocs" } });
    return {
      success: false,
      error:
        err instanceof Error ? err.message : "Failed to fetch KYC documents.",
      docs: [],
      kycWaived: false,
    };
  }
}

// ---------------------------------------------------------------------------
// getCachedOrgKycDocs — the SSR read behind "My documents" on the Document
// Vault / Profile Settings pages.
//
// An org's own KYC barely changes (upload once, reuse on every booking), so
// this is worth a real cache instead of hitting Postgres on every page view.
// 10 minutes is a safety-net TTL; saveKycDocAction below revalidates the tag
// the moment a new doc lands, so the wait is never actually felt. The
// browser-side vault UI (OrgDocumentsSection) is unaffected — it refetches
// through the live, uncached getKycDocs via react-query, so uploads show up
// instantly in the same session regardless of this cache.
// ---------------------------------------------------------------------------

// Not exported: every export from a "use server" file is treated as a Server
// Action, and Server Actions must be async functions. This plain string
// helper stays module-private; saveKycDocAction below is the only other spot
// that needs the tag, and it's in the same file.
function orgKycDocsTag(orgId: string) {
  return `kyc-docs:org:${orgId}`;
}

export async function getCachedOrgKycDocs(): Promise<PartyKycDoc[]> {
  // From the session, never a parameter: this is a server action, so anything
  // it accepted could be another org's id.
  const { id: orgId } = await getCurrentOrg();

  const read = unstable_cache(
    () => fetchKycDocsForParty(orgId, null, PartyType.ORG),
    [`kyc-docs:org:${orgId}`],
    { tags: [orgKycDocsTag(orgId)], revalidate: 600 },
  );

  try {
    return await read();
  } catch (err) {
    // A read failure shouldn't crash the page — fall back to an empty list,
    // the same graceful degradation getKycDocs gives its callers.
    console.error("[getCachedOrgKycDocs]", err);
    Sentry.captureException(err, {
      tags: { action: "getCachedOrgKycDocs" },
      extra: { orgId },
    });
    return [];
  }
}

// ---------------------------------------------------------------------------
// saveKycDoc — persist a freshly uploaded doc into the party's vault
// ---------------------------------------------------------------------------

export interface SaveKycDocInput {
  key: KycDocKey;
  label: string;
  fileUrl: string;
  fileKey: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  /**
   * The number printed on the document, as typed. Required for PAN, Aadhaar and
   * GST uploads (see lib/kyc/idNumbers.ts), ignored for the rest.
   */
  docNumber?: string;
}

export type SaveKycDocResult =
  | { success: true; docId: string }
  | { success: false; message: string };

export async function saveKycDocAction(
  party: Party,
  input: SaveKycDocInput,
): Promise<SaveKycDocResult> {
  try {
    const org = await getCurrentOrg();
    const { orgId, clientId } = await resolveParty(party, org.id);

    const docType: KycDocType = KYC_KEY_TO_DOC_TYPE[input.key];
    if (!docType) return { success: false, message: "Unknown document type." };
    // The upload finished in the browser, so the link it reports is user input.
    if (!isUploadedFileUrl(input.fileUrl)) {
      return { success: false, message: "Upload the file again." };
    }

    // Re-validated here with the form's own rules: the client check is for the
    // user's benefit, this one is the one that counts.
    const number = resolveKycNumber(docType, input.docNumber);
    if (!number.ok) return { success: false, message: number.message };

    const partyColumns: ReturnType<typeof partyColumnsForKycNumber> & {
      aadhaarEncrypted?: string | null;
    } = number.spec ? partyColumnsForKycNumber(docType, number.stored) : {};

    // The full Aadhaar, encrypted, for carriers that take it as an individual's
    // tax ID. Never the plaintext; see lib/kyc/aadhaarVault.ts.
    if (docType === KycDocType.ADHAR_CARD && number.spec) {
      const encrypted = encryptAadhaar(number.normalised);
      // Null clears a previous number rather than leave it beside a new mask.
      partyColumns.aadhaarEncrypted = encrypted;
      if (!encrypted)
        Sentry.captureMessage("AADHAAR_ENCRYPTION_KEY is not set; Aadhaar kept masked only", {
          level: "error",
          tags: { action: "saveKycDoc" },
        });
    }

    const createDoc = prisma.kycDocument.create({
      data: {
        partyType: party.partyType === "ORG" ? PartyType.ORG : PartyType.CLIENT,
        orgId,
        clientId,
        docType,
        label: input.label,
        docNumber: number.spec ? number.stored : null,
        fileUrl: input.fileUrl,
        fileKey: input.fileKey,
        fileName: input.fileName,
        fileSize: input.fileSize,
        mimeType: input.mimeType,
      },
      select: { id: true },
    });

    // Batched rather than interactive: the two writes do not depend on each
    // other, and a batch is one round trip to Neon.
    const hasPartyColumns = Object.keys(partyColumns).length > 0;
    const updateParty = !hasPartyColumns
      ? null
      : orgId
        ? prisma.org.update({
            where: { id: orgId },
            data: {
              ...partyColumns,
              // An org's GSTIN also decides place of supply on its invoices,
              // exactly as saveOrgProfileAction resolves it.
              ...(partyColumns.gstin && {
                gstStateCode: parseGstin(partyColumns.gstin)?.stateCode ?? null,
              }),
            },
            select: { id: true },
          })
        : clientId
          ? prisma.client.update({
              where: { id: clientId },
              data: partyColumns,
              select: { id: true },
            })
          : null;

    const ops: Prisma.PrismaPromise<unknown>[] = [createDoc];
    if (updateParty) ops.push(updateParty);
    const [doc] = (await prisma.$transaction(ops)) as [{ id: string }];

    if (party.partyType === "ORG" && orgId) {
      await syncOrgProfileMetadata(orgId);
      revalidateTag(orgKycDocsTag(orgId), "max");
    }
    return { success: true, docId: doc.id };
  } catch (err) {
    console.error("[saveKycDocAction]", err);
    Sentry.captureException(err, { tags: { action: "saveKycDoc" } });
    return {
      success: false,
      message: err instanceof Error ? err.message : "Failed to save document.",
    };
  }
}
