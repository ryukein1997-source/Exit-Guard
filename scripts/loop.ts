// Local evidence loop: check every 10 minutes, append cited rows.
// Production uses external cron -> /api/cron/check instead (Vercel Hobby).
// Gaps are logged honestly, never backfilled.
import { CHECK_INTERVAL_MS } from "../src/lib/config.ts";
import { runCheck } from "../src/lib/check.ts";
import { evidenceCount } from "../src/lib/db.ts";

async function cycle() {
  try {
    const r = await runCheck("local-loop");
    console.log(
      `[${new Date().toISOString()}] check #${r.checkId} tokens=${r.tokensChecked} errors=${r.errors.length} rows=${await evidenceCount()} alerts_fired=${r.alertsFired.length}`,
    );
    for (const a of r.alertsFired) {
      console.log(`  ALERT [${a.severity}] ${a.kind}: ${a.message}`);
    }
    if (r.errors.length) console.log("  errors:", r.errors.join(" | "));
  } catch (e) {
    console.error(`[${new Date().toISOString()}] cycle failed:`, e);
  }
}

await cycle();
setInterval(cycle, CHECK_INTERVAL_MS);
console.log(`loop running every ${CHECK_INTERVAL_MS / 60000} min`);
