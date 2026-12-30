/**
 * lib/ledger/vendorBills/aiReader.server.ts
 *
 * Reads the AWB lines off a vendor's PDF bill with OpenAI (chosen 2026-12-26).
 * The ONLY file that knows which AI is used: swapping provider means changing
 * these functions and the model line in lib/inngest/functions/readVendorBill.ts.
 *
 * It reads lines only. The header (bill number, date, totals) is typed by the
 * boss, and the typed total is the checksum these lines must add up to
 * (rules.ts runBillChecks), so a misread line can never post silently.
 *
 * ── HOW A READ RUNS ─────────────────────────────────────────────────────────
 *   1. uploadBillPdf      the PDF goes to OpenAI's file store (seconds)
 *   2. step.ai.infer      Inngest itself makes the long model call, so a big
 *                         bill is not cut off by our 60 second route limit
 *   3. parseReadResponse  the structured answer becomes lines
 *   4. deleteBillFile     the PDF is removed from OpenAI again
 *
 * ── SETUP ───────────────────────────────────────────────────────────────────
 *   OPENAI_API_KEY      required; set a monthly spend cap in the OpenAI console
 *   LEDGER_BILL_MODEL   optional; any model that reads PDFs and returns
 *                       structured output. Defaults to DEFAULT_BILL_MODEL.
 * ────────────────────────────────────────────────────────────────────────────
 */

import "server-only";

import type { ReadLine } from "./rules";

export const DEFAULT_BILL_MODEL = "gpt-4.1-mini";
/** About 30 tokens a line, so roughly 1,000 lines (the model's output limit). Past that, upload the Excel. */
const MAX_OUTPUT_TOKENS = 32_000;
const FILES_URL = "https://api.openai.com/v1/files";

export class BillReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BillReadError";
  }
}

export function aiReaderConfigured(): boolean {
  return Boolean(process.env.OPENAI_API_KEY?.trim());
}

export function billModel(): string {
  return process.env.LEDGER_BILL_MODEL?.trim() || DEFAULT_BILL_MODEL;
}

function apiKey(): string {
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!key) throw new BillReadError("The AI reader is not set up: OPENAI_API_KEY is missing.");
  return key;
}

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["lines"],
  properties: {
    lines: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["awb", "taxable", "gst", "total"],
        properties: {
          awb: { type: "string", description: "The waybill / AWB / tracking number exactly as printed" },
          taxable: { type: "number", description: "Charge before GST for this AWB, in rupees" },
          gst: { type: "number", description: "GST on this AWB (IGST, or CGST plus SGST), in rupees" },
          total: { type: "number", description: "Charge including GST for this AWB, in rupees" },
        },
      },
    },
  },
} as const;

const INSTRUCTIONS = [
  "You read courier and freight vendor bills for an Indian logistics company.",
  "Return one entry per shipment (AWB, waybill or tracking number) billed on the document, in the order printed.",
  "If one AWB appears on several rows (freight, fuel, surcharges), add them into one entry.",
  "Amounts are in Indian rupees: drop currency symbols and thousands separators.",
  "If GST is only shown as a bill total, not per line, work each line's GST at the bill's rate.",
  "Do not include summary, subtotal, tax or grand total rows as lines.",
  "Do not invent AWBs. If the document holds no AWB level detail, return an empty list.",
].join(" ");

/** Step 1. Returns OpenAI's file id. */
export async function uploadBillPdf(bytes: Uint8Array, fileName: string): Promise<string> {
  const form = new FormData();
  form.append("purpose", "user_data");
  form.append("file", new Blob([new Uint8Array(bytes)], { type: "application/pdf" }), fileName || "bill.pdf");
  const res = await fetch(FILES_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey()}` },
    body: form,
    signal: AbortSignal.timeout(45_000),
  });
  const json = (await res.json().catch(() => null)) as { id?: string; error?: { message?: string } } | null;
  if (!res.ok || !json?.id) {
    throw new BillReadError(`The AI reader would not take the PDF (${json?.error?.message ?? `status ${res.status}`}).`);
  }
  return json.id;
}

/** Step 2's request body, in OpenAI chat completions format. */
export function buildReadRequest(fileId: string, vendorName: string) {
  return {
    messages: [
      { role: "system" as const, content: INSTRUCTIONS },
      {
        role: "user" as const,
        content: [
          { type: "file" as const, file: { file_id: fileId } },
          { type: "text" as const, text: `This bill is from ${vendorName}. Extract the AWB lines.` },
        ],
      },
    ],
    max_completion_tokens: MAX_OUTPUT_TOKENS,
    response_format: {
      type: "json_schema" as const,
      json_schema: { name: "vendor_bill_lines", strict: true, schema: SCHEMA },
    },
  };
}

/** Step 3. Throws BillReadError with a message fit for the boss. */
export function parseReadResponse(json: unknown): ReadLine[] {
  const r = json as {
    error?: { message?: string };
    choices?: Array<{ finish_reason?: string; message?: { content?: string | null; refusal?: string | null } }>;
  } | null;
  if (!r || r.error) throw new BillReadError(`The AI reader failed (${r?.error?.message ?? "no answer"}).`);
  const choice = r.choices?.[0];
  if (choice?.finish_reason === "length") {
    throw new BillReadError(
      "This bill has too many lines to read from the PDF in one go. Upload the vendor's Excel or CSV statement instead.",
    );
  }
  if (choice?.message?.refusal) throw new BillReadError(`The AI reader refused: ${choice.message.refusal}`);
  const text = choice?.message?.content;
  if (!text) throw new BillReadError("The AI reader returned nothing it could use. Paste the lines instead.");

  let parsed: { lines?: Array<{ awb: string; taxable: number; gst: number; total: number }> };
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new BillReadError("The AI reader's answer was not readable. Try again, or paste the lines.");
  }
  const r2 = (n: unknown) => Math.round(Number(n) * 100) / 100;
  return (parsed.lines ?? [])
    .filter((l) => l && typeof l.awb === "string" && l.awb.trim())
    .map((l, i) => ({ lineNo: i + 1, awb: l.awb.trim(), taxable: r2(l.taxable), gst: r2(l.gst), total: r2(l.total) }))
    .filter((l) => [l.taxable, l.gst, l.total].every(Number.isFinite));
}

/** Step 4. Best effort: a file left behind costs nothing and expires. */
export async function deleteBillFile(fileId: string): Promise<void> {
  try {
    await fetch(`${FILES_URL}/${encodeURIComponent(fileId)}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${apiKey()}` },
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    // Ignored on purpose.
  }
}
