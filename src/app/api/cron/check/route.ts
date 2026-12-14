import { NextRequest, NextResponse } from "next/server";
import { runCheck } from "@/lib/check";

// External cron trigger (GitHub Actions / cron-job.org every ~10 min in
// production; Vercel Hobby native cron is too coarse). Secret-gated when
// CRON_SECRET is set; open in local dev.
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (secret) {
    const given =
      req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ??
      req.nextUrl.searchParams.get("secret");
    if (given !== secret) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }
  }
  try {
    const result = await runCheck("cron");
    return NextResponse.json(result);
  } catch (e) {
    // e.g. Turso unreachable: report a handled JSON error (502) so the
    // external cron sees the failure without an unhandled 500.
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 502 },
    );
  }
}
