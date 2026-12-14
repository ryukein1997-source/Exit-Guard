// Prove the autonomous loop instantly: one check cycle, cited rows appended.
import { runCheck } from "../src/lib/check.ts";
import { evidenceCount, recentEvidence } from "../src/lib/db.ts";

const result = await runCheck("check:once");
console.log("check:", JSON.stringify(result));
console.log("evidence rows total:", await evidenceCount());
for (const r of await recentEvidence(4)) {
  console.log(
    `${r.fetched_at} ${r.symbol} price=${r.price_usd} top_pool_reserve=$${Math.round(r.top_pool_reserve_usd ?? 0).toLocaleString()} source=${r.source}`,
  );
}
