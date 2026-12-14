import { NextRequest, NextResponse } from "next/server";
import { jupiterExecute } from "@/lib/coingecko";

// Relay a wallet-signed exit tx to Jupiter managed landing.
// POST { signedTransaction (base64), requestId } -> { status, signature }
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const signed = String(body?.signedTransaction ?? "");
    const requestId = String(body?.requestId ?? "");
    if (!signed || !requestId) {
      return NextResponse.json(
        { error: "Pass signedTransaction and requestId" },
        { status: 400 },
      );
    }
    const result = await jupiterExecute(signed, requestId);
    return NextResponse.json({
      ...result,
      explorerUrl: result.signature
        ? `https://solscan.io/tx/${result.signature}`
        : null,
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 502 },
    );
  }
}
