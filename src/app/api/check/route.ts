import { NextRequest, NextResponse } from "next/server";
import {
  fetchToken,
  fetchWallet,
  fetchWalletPnl,
  hasAnalystKey,
} from "@/lib/coingecko";
import { estimateExit } from "@/lib/exit-model";

// GET /api/check?wallet=<solana address>
// Paper value vs exit-adjusted value per holding, every figure cited.
export async function GET(req: NextRequest) {
  const wallet = req.nextUrl.searchParams.get("wallet") ?? "";
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(wallet)) {
    return NextResponse.json(
      { error: "Pass a valid Solana wallet address as ?wallet=" },
      { status: 400 },
    );
  }
  try {
    let snapshot;
    try {
      snapshot = await fetchWallet(wallet);
    } catch {
      return NextResponse.json(
        { error: "Wallet data is unavailable from the data provider right now. Try again in a minute, or check a different wallet." },
        { status: 502 },
      );
    }
    // PnL join: "up Nx on paper, Mx if you exit now". Failure degrades to
    // pnl: null — the exit numbers never depend on it.
    const pnl = await fetchWalletPnl(wallet).catch(() => null);
    const pnlByMint = new Map((pnl?.tokens ?? []).map((t) => [t.mint, t]));
    const rows = [];
    // Largest positions first, capped so a dust-heavy wallet cannot time
    // the request out; the remainder is reported, never silently dropped.
    const holdings = snapshot.holdings
      .filter((h) => h.mint)
      .sort((a, b) => (b.paperValueUsd ?? 0) - (a.paperValueUsd ?? 0));
    const MAX_ROWS = 30;
    const truncatedHoldings = Math.max(0, holdings.length - MAX_ROWS);
    for (const h of holdings.slice(0, MAX_ROWS)) {
      // A mint CoinGecko has no onchain data for (404) must degrade to a
      // labelled unavailable row — never fail the whole check.
      let token, citation;
      try {
        ({ token, citation } = await fetchToken(h.mint));
      } catch {
        const paperUsd = h.paperValueUsd;
        rows.push({
          mint: h.mint,
          symbol: h.symbol,
          balance: h.balance,
          decimals: null,
          priceUsd: h.priceUsd,
          paperUsd,
          estimate: null,
          topPool: null,
          citation: {
            value: null,
            endpoint: "token data unavailable from provider for this mint",
            fetchedAt: new Date().toISOString(),
            source: "demo-snapshot",
          },
          pnl: null,
          unavailable: true,
        });
        continue;
      }
      const priceUsd = h.priceUsd ?? token.priceUsd;
      const paperUsd =
        h.paperValueUsd ?? (priceUsd !== null ? h.balance * priceUsd : null);
      const estimate = paperUsd !== null ? estimateExit(paperUsd, token) : null;
      const tokenPnl = pnlByMint.get(h.mint) ?? null;
      rows.push({
        mint: h.mint,
        symbol: token.symbol || h.symbol,
        balance: h.balance,
        decimals: token.decimals,
        priceUsd,
        paperUsd,
        estimate,
        topPool: token.topPools[0] ?? null,
        citation,
        pnl: tokenPnl
          ? {
              ...tokenPnl,
              // Exit multiple: what the paper multiple becomes after the
              // haircut — proceeds / invested.
              exitMultiple:
                estimate && paperUsd
                  ? tokenPnl.totalInvestedUsd
                    ? estimate.proceedsMidUsd / tokenPnl.totalInvestedUsd
                    : tokenPnl.paperMultiple
                      ? tokenPnl.paperMultiple *
                        (estimate.proceedsMidUsd / paperUsd)
                      : null
                  : null,
            }
          : null,
      });
      await new Promise((r) => setTimeout(r, 400));
    }
    const totalPaper = rows.reduce((s, r) => s + (r.paperUsd ?? 0), 0);
    const totalExit = rows.reduce(
      (s, r) => s + (r.estimate?.proceedsMidUsd ?? r.paperUsd ?? 0),
      0,
    );
    return NextResponse.json({
      wallet,
      demo: snapshot.demo,
      analyst: hasAnalystKey(),
      walletCitation: snapshot.citation,
      pnl: pnl
        ? {
            demo: pnl.demo,
            totalRealizedPnlUsd: pnl.totalRealizedPnlUsd,
            totalUnrealizedPnlUsd: pnl.totalUnrealizedPnlUsd,
            citation: pnl.citation,
          }
        : null,
      totalPaperUsd: totalPaper,
      totalExitAdjustedUsd: totalExit,
      gapUsd: totalPaper - totalExit,
      rows,
      truncatedHoldings,
    });
  } catch {
    return NextResponse.json(
      { error: "Check failed unexpectedly. Try again in a minute." },
      { status: 502 },
    );
  }
}
