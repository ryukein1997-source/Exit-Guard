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
    const snapshot = await fetchWallet(wallet);
    // PnL join: "up Nx on paper, Mx if you exit now". Failure degrades to
    // pnl: null — the exit numbers never depend on it.
    const pnl = await fetchWalletPnl(wallet).catch(() => null);
    const pnlByMint = new Map((pnl?.tokens ?? []).map((t) => [t.mint, t]));
    const rows = [];
    for (const h of snapshot.holdings) {
      if (!h.mint) continue;
      const { token, citation } = await fetchToken(h.mint);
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
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 502 },
    );
  }
}
