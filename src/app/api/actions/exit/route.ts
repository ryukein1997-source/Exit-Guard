import { NextRequest, NextResponse } from "next/server";
import { ACTION_HEADERS } from "@/lib/action-headers";
import { alertsForMint } from "@/lib/alerts";
import { fetchToken } from "@/lib/coingecko";
import { PRODUCT_NAME } from "@/lib/config";
import { reserveHistory } from "@/lib/db";
import { BASE58_RE, buildExitTransaction, ExitError } from "@/lib/exit-tx";

// Solana Action: one-click exit to USDC, sized from the signer's live
// balance at POST time. GET card carries the agent's evidence one-liner
// (reserve trend from self-sampled history + latest alert, if any).
// Server never touches keys; the wallet signs the unsigned Jupiter tx.

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: ACTION_HEADERS });
}

function origin(req: NextRequest): string {
  return (
    process.env.NEXT_PUBLIC_APP_URL ??
    `${req.nextUrl.protocol}//${req.nextUrl.host}`
  );
}

export async function GET(req: NextRequest) {
  const mint = req.nextUrl.searchParams.get("mint") ?? "";
  if (!BASE58_RE.test(mint)) {
    return NextResponse.json(
      { message: "Pass a valid token mint as ?mint=" },
      { status: 400, headers: ACTION_HEADERS },
    );
  }
  let symbol = mint.slice(0, 4);
  let evidenceLine = "Exit-risk data by CoinGecko API.";
  try {
    const { token, citation } = await fetchToken(mint);
    symbol = token.symbol || symbol;
    const top = token.topPools[0];
    const history = (await reserveHistory(mint, 500).catch(() => [])).reverse();
    const reserves = history
      .map((r: any) => r.top_pool_reserve_usd)
      .filter((v: any) => typeof v === "number" && v > 0);
    let trend = "";
    if (reserves.length >= 2) {
      const peak = Math.max(...reserves);
      const latest = reserves[reserves.length - 1];
      const drop = (1 - latest / peak) * 100;
      trend =
        drop >= 1
          ? ` Top-pool reserve −${drop.toFixed(0)}% from sampled peak ($${Math.round(peak).toLocaleString()} → $${Math.round(latest).toLocaleString()}, ${reserves.length} agent samples).`
          : ` Top-pool reserve $${Math.round(latest).toLocaleString()} (${reserves.length} agent samples).`;
    } else if (top) {
      trend = ` Top-pool reserve $${Math.round(top.reserveUsd).toLocaleString()} on ${top.dex}.`;
    }
    const alert = (await alertsForMint(mint, 1).catch(() => []))[0];
    evidenceLine =
      `${trend} ${alert ? `Latest agent alert: ${alert.message} ` : ""}` +
      `Fetched ${citation.fetchedAt} via ${citation.source}.`;
  } catch {
    // Card still renders; POST is where route/balance truth is decided.
  }

  const base = `${origin(req)}/api/actions/exit?mint=${mint}`;
  return NextResponse.json(
    {
      type: "action",
      icon: `${origin(req)}/icon.svg`,
      title: `Exit ${symbol} → USDC`,
      description:
        `${PRODUCT_NAME} sized this exit from live pool depth.${evidenceLine} ` +
        `You sign in your own wallet; the server never holds keys.`,
      label: `Exit ${symbol}`,
      links: {
        actions: [
          { type: "transaction", label: "Exit 100%", href: `${base}&pct=100` },
          { type: "transaction", label: "Exit 50%", href: `${base}&pct=50` },
          {
            type: "transaction",
            label: "Exit custom %",
            href: `${base}&pct={pct}`,
            parameters: [
              {
                name: "pct",
                label: "Percent of balance to exit",
                type: "number",
                required: true,
                min: 1,
                max: 100,
              },
            ],
          },
        ],
      },
    },
    { headers: ACTION_HEADERS },
  );
}

export async function POST(req: NextRequest) {
  const mint = req.nextUrl.searchParams.get("mint") ?? "";
  const pct = Number(req.nextUrl.searchParams.get("pct") ?? "100");
  const slippageBps = Number(req.nextUrl.searchParams.get("slippageBps") ?? "300");
  let account = "";
  try {
    const body = await req.json();
    account = String(body?.account ?? "");
  } catch {
    return NextResponse.json(
      { message: "POST body must be JSON { account }" },
      { status: 400, headers: ACTION_HEADERS },
    );
  }
  try {
    const built = await buildExitTransaction({
      account,
      mint,
      pct: Number.isFinite(pct) ? pct : 100,
      slippageBps: Number.isFinite(slippageBps) ? slippageBps : 300,
    });
    return NextResponse.json(
      { type: "transaction", transaction: built.transaction, message: built.message },
      { headers: ACTION_HEADERS },
    );
  } catch (e) {
    const status = e instanceof ExitError ? e.status : 502;
    return NextResponse.json(
      { message: e instanceof Error ? e.message : String(e) },
      { status, headers: ACTION_HEADERS },
    );
  }
}
