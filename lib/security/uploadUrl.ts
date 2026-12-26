/**
 * lib/security/uploadUrl.ts
 *
 * Is this a link to a file WE store?
 *
 * The browser uploads straight to UploadThing and then hands the resulting URL
 * to a server action, so that URL is user input. Left unchecked it is a problem
 * twice over: staff open these links from the admin panel (a customer could
 * plant any page behind a "PAN card"), and the carrier adapters download them
 * from our server (a customer could point that request at an internal address).
 *
 * Only https links on UploadThing's own hosts pass. No server imports, so the same
 * check runs in the form schemas and in the actions.
 */

import { z } from "zod";

const EXACT_HOSTS = new Set(["utfs.io", "ufs.sh", "uploadthing.com"]);
const HOST_SUFFIXES = [".ufs.sh", ".uploadthing.com"];

export function isUploadedFileUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
  const host = url.hostname.toLowerCase();
  return EXACT_HOSTS.has(host) || HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

/** Drop-in for `z.string().url()` wherever the URL is one of our uploads. */
export const uploadedFileUrl = z
  .string()
  .refine(isUploadedFileUrl, { message: "Upload the file again." });
