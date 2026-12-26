import "server-only";

/**
 * lib/quotes/attachPdf.server.ts
 *
 * Puts a finished quote PDF upload on its quote. Called only by the UploadThing
 * callback, which has no session and passes the org its middleware verified. Not
 * a server action, for the reason in lib/documentVault/saveClientDocument.server.ts.
 */

import { revalidatePath } from "next/cache";
import * as Sentry from "@sentry/nextjs";
import { prisma } from "@/utils/db";

export async function attachQuotePdf(input: {
  orgId: string;
  quoteId: string;
  pdfUrl: string;
  pdfKey: string;
}): Promise<void> {
  try {
    await prisma.quote.update({
      where: { id: input.quoteId, orgId: input.orgId },
      data: { pdfUrl: input.pdfUrl, pdfKey: input.pdfKey },
    });
    revalidatePath("/quotes");
  } catch (error) {
    Sentry.captureException(error, {
      tags: { location: "attachQuotePdf" },
      extra: { quoteId: input.quoteId },
    });
  }
}
