// Exit-model regression tests against the recorded 2026-12-10 Jupiter
// validation points (research/exit-model.md). Pure math, no network.
import { cpProceeds, estimateExit, haircutLight } from "../src/lib/exit-model.ts";
import type { TokenInfo } from "../src/lib/types.ts";

let failures = 0;
function expect(name: string, got: number, want: number, tolPct: number) {
  const err = Math.abs(got - want) / want * 100;
  const ok = err <= tolPct;
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}: got ${got.toFixed(2)} want ~${want} (err ${err.toFixed(2)}%, tol ${tolPct}%)`);
}

// Punch/SOL: R=$142,156, sell paper $7,108 -> CP $6,462 (Jupiter $6,459)
expect("Punch CP 5%", cpProceeds(7108, 142156), 6462, 0.1);
// QNTS: R=$49,160 sell $2,458 -> CP $2,235
expect("QNTS CP 5%", cpProceeds(2458, 49160), 2235, 0.1);
// BONK scale: $10k into R_mid $2.62M -> haircut ~0.76%
const bonkHaircut = (1 - cpProceeds(10000, 2620000) / 10000) * 100;
expect("BONK haircut %", bonkHaircut, 0.76, 2);

// Band estimator: one-sided total reserve trap. QNTS total $25,305 one-sided,
// top pool $49,160 -> R_mid = max(49160, 50610) capped 2.5x = 50610.
const qnts: TokenInfo = {
  mint: "x", symbol: "QNTS", name: "", decimals: 6, priceUsd: 0.001,
  totalReserveUsdOneSided: 25305,
  topPools: [{
    address: "p", name: "QNTS / SOL", dex: "pumpswap", reserveUsd: 49160,
    basePriceUsd: 0.001, priceChangeH1: 0, priceChangeH24: 0,
    volumeH24Usd: 0, poolCreatedAt: null,
  }],
};
const est = estimateExit(2458, qnts)!;
expect("QNTS R_mid", est.reserveMidUsd, 50610, 0.01);
console.log(`QNTS estimate: mid $${est.proceedsMidUsd.toFixed(0)} band $${est.proceedsLoUsd.toFixed(0)}-$${est.proceedsHiUsd.toFixed(0)} haircut ${est.haircutMidPct.toFixed(2)}% light=${est.light}`);
if (est.light !== "red") { failures++; console.log("FAIL QNTS light should be red"); }
if (!(est.proceedsLoUsd <= est.proceedsMidUsd && est.proceedsMidUsd <= est.proceedsHiUsd)) {
  failures++; console.log("FAIL band ordering");
}

// Punch cap: total_reserve > top pool must not inflate R_mid past 2.5x floor.
const punch: TokenInfo = {
  ...qnts, symbol: "Punch", totalReserveUsdOneSided: 400000,
  topPools: [{ ...qnts.topPools[0], reserveUsd: 142156 }],
};
expect("Punch R_mid cap", estimateExit(7108, punch)!.reserveMidUsd, 2.5 * 142156, 0.01);

// Traffic lights
for (const [h, want] of [[1, "green"], [5, "amber"], [12, "red"]] as const) {
  if (haircutLight(h) !== want) { failures++; console.log(`FAIL light ${h}%`); }
}

console.log(failures === 0 ? "ALL PASS" : `${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
