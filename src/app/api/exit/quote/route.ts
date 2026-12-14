import { NextRequest, NextResponse } from "next/server";
import { buildExitTransaction, ExitError } from "@/lib/exit-tx";

// Internal sibling of the public Action POST: same builder, richer
// envelope (requestId for Jupiter managed landing after signing).
// POST { account, mint, pct, slippageBps?, amountRaw? }
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const built = await buildExitTransaction({
      account: String(body?.account ?? ""),
      mint: String(body?.mint ?? ""),
      pct: Number(body?.pct ?? 100),
      slippageBps: body?.slippageBps ? Number(body.slippageBps) : undefined,
      amountRawOverride: body?.amountRaw ? String(body.amountRaw) : undefined,
    });
    return NextResponse.json(built);
  } catch (e) {
    const status = e instanceof ExitError ? e.status : 502;
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status },
    );
  }
}
