/**
 * app/api/rates/job-status/route.ts   (Next.js App Router)
 * ──────────────────────────────────────────────────────────
 * Thin proxy so the browser can poll job status without knowing the
 * service URL or secret key.
 *
 * GET /api/rates/job-status?jobId=xxx
 */
import { NextRequest, NextResponse } from "next/server";
import { getArenaAuth } from "@/utils/arena-auth";
import { getRateJobStatus } from "@/lib/services/domesticRate.service";

export async function GET(req: NextRequest) {
  const { isArenaMember } = await getArenaAuth();
  if (!isArenaMember) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const jobId = req.nextUrl.searchParams.get("jobId");
  if (!jobId) return NextResponse.json({ error: "jobId required" }, { status: 400 });

  try {
    const status = await getRateJobStatus(jobId);
    return NextResponse.json(status);
  } catch (err) {
    console.error("[rates/job-status]", err);
    return NextResponse.json({ error: "Could not read the job status." }, { status: 500 });
  }
}