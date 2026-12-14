import type { ExitEstimate, TokenInfo, TrafficLight } from "./types.ts";

// Exit model v1 — validated 2026-12-10 against 36 live Jupiter quotes on
// 12 Solana pools (research/exit-model.md). Mean |error| at retail size
// (sell = 1-5% of top-pool reserve): 0.7-1.6%, one-sided conservative
// (model proceeds <= actual), which is the right direction for a risk tool.
//
// Constant-product core: selling paper value P into a balanced pool with
// both-sides reserve R returns (R/2)*P/(R/2+P); haircut = P/(R/2+P).
// Estimator is a band, not a point:
//   R_lo  = top pool reserve (one pool, CP)          -> conservative floor
//   R_mid = max(R_lo, 2 x total_reserve_one_sided)   -> aggregate depth,
//           capped at 2.5 x R_lo (Punch outlier: total_reserve overstated
//           routable depth by +20% at 20% size)
//   band  = [ CP(P,R_lo)*0.97 , min(P, CP(P,1.5*R_mid)) ]
// Fees enter multiplicatively on the mid estimate.

const FEE_BY_DEX: Record<string, number> = {
  pumpswap: 0.01,
  raydium: 0.0025,
  orca: 0.0025,
};
const DEFAULT_FEE = 0.005;

export function cpProceeds(paperUsd: number, reserveBothSidesUsd: number): number {
  if (paperUsd <= 0) return 0;
  if (reserveBothSidesUsd <= 0) return 0;
  const half = reserveBothSidesUsd / 2;
  return (half * paperUsd) / (half + paperUsd);
}

export function haircutLight(haircutPct: number): TrafficLight {
  if (!Number.isFinite(haircutPct)) return "unknown";
  if (haircutPct < 2) return "green";
  if (haircutPct <= 8) return "amber";
  return "red";
}

const LIGHT_RANK: Record<TrafficLight, number> = {
  green: 0,
  unknown: 1,
  amber: 2,
  red: 3,
};

export function worstLight(...lights: TrafficLight[]): TrafficLight {
  return lights.reduce((a, b) => (LIGHT_RANK[b] > LIGHT_RANK[a] ? b : a), "green");
}

export function estimateExit(paperUsd: number, token: TokenInfo): ExitEstimate | null {
  const topPool = token.topPools[0];
  if (!topPool || paperUsd <= 0) return null;
  const rLo = topPool.reserveUsd;
  if (!(rLo > 0)) return null;

  const aggregate = token.totalReserveUsdOneSided
    ? 2 * token.totalReserveUsdOneSided
    : rLo;
  const rMid = Math.min(Math.max(rLo, aggregate), 2.5 * rLo);
  const fee = FEE_BY_DEX[topPool.dex] ?? DEFAULT_FEE;

  const proceedsMid = cpProceeds(paperUsd, rMid) * (1 - fee);
  const proceedsLo = cpProceeds(paperUsd, rLo) * 0.97;
  const proceedsHi = Math.min(paperUsd, cpProceeds(paperUsd, 1.5 * rMid));

  const pct = (proceeds: number) => (1 - proceeds / paperUsd) * 100;
  const haircutMidPct = pct(proceedsMid);

  return {
    paperUsd,
    proceedsMidUsd: proceedsMid,
    proceedsLoUsd: proceedsLo,
    proceedsHiUsd: proceedsHi,
    haircutMidPct,
    haircutLoPct: pct(proceedsHi),
    haircutHiPct: pct(proceedsLo),
    reserveTopPoolUsd: rLo,
    reserveMidUsd: rMid,
    light: haircutLight(haircutMidPct),
    components: {
      slippageAtSizePct: pct(cpProceeds(paperUsd, rMid)),
      feePct: fee * 100,
      note: `CP band: floor pool $${Math.round(rLo).toLocaleString()} vs aggregate depth $${Math.round(rMid).toLocaleString()} (2x one-sided total reserve, capped 2.5x floor)`,
    },
  };
}
