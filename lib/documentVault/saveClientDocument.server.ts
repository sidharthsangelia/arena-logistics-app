import "server-only";

/**
 * lib/documentVault/saveClientDocument.server.ts
 *
 * Records a finished client KYC upload. Called only by the UploadThing callback
 * (app/api/uploadthing/core.ts), which has no session and so passes the org its
 * middleware already verified.
 *
 * This used to be a server action that accepted an orgId. A server action can be
 * called by any browser, so any account could have written documents, a PAN or a
 * GSTIN onto another org's client. Keep it out of "use server" files.
 */

import { revalidatePath } from "next/cache";
import { prisma } from "@/utils/db";
import {
  saveKycDocumentSchema,
  type SaveKycDocumentInput,
} from "@/lib/validations/clientsDocument.schema";
import type { Prisma } from "@/generated/prisma";
import {
  isStoredKycNumber,
  kycNumberSpecForDocType,
  partyColumnsForKycNumber,
} from "@/lib/kyc/idNumbers";
import { decryptAadhaar } from "@/lib/kyc/aadhaarVault";

type SaveResult =
  | { success: true; documentId: string }
  | { success: false; message: string };

export async function saveClientKycDocument(
  orgId: string,
  input: SaveKycDocumentInput,
): Promise<SaveResult> {
  try {
    const data = saveKycDocumentSchema.parse(input);

    // Checked in the upload middleware too. Repeated because this write also
    // changes the identity numbers on the client record.
    const client = await prisma.client.findFirst({
      where: { id: data.clientId, orgId, deletedAt: null },
      select: { id: true },
    });
    if (!client) return { success: false, message: "Client not found." };

    // PAN, Aadhaar and GST uploads must carry their number, already in stored
    // form (the upload middleware resolved it). Re-checked here
    // because this is the write that counts.
    const needsNumber = kycNumberSpecForDocType(data.docType) !== null;
    const docNumber = needsNumber ? (data.docNumber ?? null) : null;
    if (needsNumber && (!docNumber || !isStoredKycNumber(data.docType, docNumber))) {
      return { success: false, message: "This document needs a valid number." };
    }
    const partyColumns: ReturnType<typeof partyColumnsForKycNumber> & {
      aadhaarEncrypted?: string | null;
    } = docNumber ? partyColumnsForKycNumber(data.docType, docNumber) : {};

    // The ciphertext is only accepted if it decrypts to the Aadhaar whose last
    // four digits are in docNumber, so a caller cannot pin a different number
    // to this client. Null (no key configured) clears any previous number.
    if (data.docType === "ADHAR_CARD" && docNumber) {
      const full = decryptAadhaar(data.aadhaarEncrypted);
      if (data.aadhaarEncrypted && (!full || !docNumber.endsWith(full.slice(-4)))) {
        return { success: false, message: "This document needs a valid number." };
      }
      partyColumns.aadhaarEncrypted = full ? data.aadhaarEncrypted : null;
    }

    const createDoc = prisma.clientDocument.create({
      data: {
        orgId,
        clientId:    data.clientId,
        docType:     data.docType,
        label:       data.label,
        docNumber,
        description: data.description ?? null,
        fileUrl:     data.fileUrl,
        fileKey:     data.fileKey,
        fileName:    data.fileName,
        fileSize:    data.fileSize,
        mimeType:    data.mimeType,
      },
      select: { id: true },
    });

    // Batched: one round trip, and the number never lands on the document
    // without also landing on the client the carrier payload reads from.
    const ops: Prisma.PrismaPromise<unknown>[] = [createDoc];
    if (Object.keys(partyColumns).length > 0) {
      ops.push(
        prisma.client.update({
          where: { id: data.clientId },
          data: partyColumns,
          select: { id: true },
        }),
      );
    }
    const [doc] = (await prisma.$transaction(ops)) as [{ id: string }];

    revalidatePath(`/clients/${data.clientId}`);
    return { success: true, documentId: doc.id };
  } catch (error) {
    console.error("saveClientKycDocument", error);
    return { success: false, message: "Failed to save document." };
  }
}
