// Evaluate alert policy over the full sampled history once (the loop does
// this every cycle; this proves it against history accumulated so far).
import { alertCount, evaluateAll, recentAlerts } from "../src/lib/alerts.ts";

const fired = await evaluateAll();
console.log(`fired ${fired.length} new alert(s); total ${await alertCount()}`);
for (const a of fired) console.log(`[${a.severity}] ${a.kind} ${a.symbol}: ${a.message}`);
for (const a of await recentAlerts(5)) {
  console.log(`ledger #${a.id} ${a.created_at} [${a.severity}] ${a.kind} ${a.symbol}`);
}
