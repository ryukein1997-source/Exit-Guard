import { evaluateAll, type FiredAlert } from "./alerts.ts";
import { WATCHLIST } from "./config.ts";
import { fetchToken, fetchTopHolders } from "./coingecko.ts";
import { getDb } from "./db.ts";

// One autonomous check cycle: re-fetch every watched token, append cited
// evidence rows. Idempotent per trigger window via a simple in-process lock
// (production adds a DB cycle-lock for dual cron triggers).
let running = false;

export async function runCheck(trigger: string): Promise<{
  checkId: number;
  tokensChecked: number;
  errors: string[];
  alertsFired: FiredAlert[];
  skipped?: boolean;
}> {
  if (running)
    return { checkId: -1, tokensChecked: 0, errors: [], alertsFired: [], skipped: true };
  running = true;
  const db = getDb();
  const startedAt = new Date().toISOString();
  const info = db
    .prepare(`INSERT INTO checks (started_at, trigger) VALUES (?, ?)`)
    .run(startedAt, trigger);
  const checkId = Number(info.lastInsertRowid);
  const errors: string[] = [];
  let tokensChecked = 0;

  const insert = db.prepare(`
    INSERT INTO evidence (
      check_id, fetched_at, mint, symbol, price_usd,
      total_reserve_one_sided_usd, top_pool, top_pool_dex,
      top_pool_reserve_usd, reserve_mid_usd, price_change_h1,
      price_change_h24, volume_h24_usd, top10_holder_pct, source, endpoint
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  try {
    for (const w of WATCHLIST) {
      try {
        const { token, citation } = await fetchToken(w.mint);
        const top = token.topPools[0];
        const reserveMid = top
          ? Math.min(
              Math.max(
                top.reserveUsd,
                token.totalReserveUsdOneSided
                  ? 2 * token.totalReserveUsdOneSided
                  : top.reserveUsd,
              ),
              2.5 * top.reserveUsd,
            )
          : null;

        let top10Pct: number | null = null;
        try {
          const th = await fetchTopHolders(w.mint);
          if (th) {
            top10Pct = th.holders
              .slice(0, 10)
              .reduce((s, h) => s + (h.percentage ?? 0), 0);
          }
        } catch {
          // holders are Analyst-only; absence stays null, never faked
        }

        insert.run(
          checkId,
          citation.fetchedAt,
          w.mint,
          token.symbol || w.symbol,
          token.priceUsd,
          token.totalReserveUsdOneSided,
          top?.address ?? null,
          top?.dex ?? null,
          top?.reserveUsd ?? null,
          reserveMid,
          top?.priceChangeH1 ?? null,
          top?.priceChangeH24 ?? null,
          top?.volumeH24Usd ?? null,
          top10Pct,
          citation.source,
          citation.endpoint,
        );
        tokensChecked++;
      } catch (e) {
        errors.push(`${w.symbol}: ${e instanceof Error ? e.message : String(e)}`);
      }
      // Space calls: GT-free limit ~30/min; Analyst 500 RPM. 700ms is safe.
      await new Promise((r) => setTimeout(r, 700));
    }
  } finally {
    db.prepare(
      `UPDATE checks SET finished_at = ?, tokens_checked = ?, errors = ? WHERE id = ?`,
    ).run(
      new Date().toISOString(),
      tokensChecked,
      errors.length ? JSON.stringify(errors) : null,
      checkId,
    );
    running = false;
  }

  // Policy pass over the freshly extended evidence history. Alert
  // evaluation must never break the check cycle itself.
  let alertsFired: FiredAlert[] = [];
  try {
    alertsFired = evaluateAll();
  } catch (e) {
    errors.push(`alerts: ${e instanceof Error ? e.message : String(e)}`);
  }

  return { checkId, tokensChecked, errors, alertsFired };
}
