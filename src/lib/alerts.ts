import { dbAll, dbGet, dbRun } from "./db.ts";
import { cpProceeds, haircutLight } from "./exit-model.ts";

// Alert policy over the agent's self-sampled evidence store.
// No endpoint sells reserve history, so every trend below is computed from
// rows the agent itself appended on schedule — each alert cites the exact
// evidence rows (endpoint + fetched_at) that triggered it.
//
// Policy (thresholds are product decisions, stated here and in the UI):
//   reserve-drain:  top-pool reserve down >=15% from trailing peak (amber),
//                   >=30% (red). Window: all sampled history (<=7 days).
//   holder-move:    top-10 holder share moves >=3 pts between first and
//                   latest sampled values (amber), >=6 pts (red).
//                   Analyst-only data; absent values never alert.
//   haircut-drift:  haircut on a $1,000 reference exit worsens by >=3 pts
//                   vs the best sampled state (amber), >=6 pts (red), or
//                   crosses into red territory (>=8% haircut).
// Dedupe: same mint+kind re-fires at most once per 6h unless severity
// escalates. Alerts are append-only; the ledger is the audit trail.

export const POLICY = {
  drainAmberPct: 15,
  drainRedPct: 30,
  holderAmberPts: 3,
  holderRedPts: 6,
  haircutAmberPts: 3,
  haircutRedPts: 6,
  referenceExitUsd: 1000,
  cooldownMs: 6 * 60 * 60 * 1000,
} as const;

export interface FiredAlert {
  id: number;
  mint: string;
  symbol: string;
  severity: "amber" | "red";
  kind: string;
  message: string;
}

interface Row {
  fetched_at: string;
  top_pool_reserve_usd: number | null;
  reserve_mid_usd: number | null;
  price_usd: number | null;
  top10_holder_pct: number | null;
  source: string;
  endpoint: string;
}

const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

function refHaircutPct(reserveMidUsd: number | null): number | null {
  if (!reserveMidUsd || reserveMidUsd <= 0) return null;
  const proceeds = cpProceeds(POLICY.referenceExitUsd, reserveMidUsd);
  return (1 - proceeds / POLICY.referenceExitUsd) * 100;
}

async function shouldFire(
  mint: string,
  kind: string,
  severity: "amber" | "red",
  now: number,
): Promise<boolean> {
  const last = await dbGet(
    `SELECT created_at, severity FROM alerts
     WHERE mint = ? AND kind = ? ORDER BY id DESC LIMIT 1`,
    [mint, kind],
  );
  if (!last) return true;
  const age = now - Date.parse(last.created_at);
  if (age >= POLICY.cooldownMs) return true;
  // Escalation inside cooldown still fires.
  return severity === "red" && last.severity !== "red";
}

async function insertAlert(
  mint: string,
  symbol: string,
  severity: "amber" | "red",
  kind: string,
  message: string,
  evidence: Record<string, unknown>,
): Promise<FiredAlert> {
  const actionUrl = `/api/actions/exit?mint=${mint}&pct=100`;
  const info = await dbRun(
    `INSERT INTO alerts (created_at, mint, symbol, severity, kind, message, evidence_json, action_url)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      new Date().toISOString(),
      mint,
      symbol,
      severity,
      kind,
      message,
      JSON.stringify(evidence),
      actionUrl,
    ],
  );
  return {
    id: Number(info.lastInsertRowid),
    mint,
    symbol,
    severity,
    kind,
    message,
  };
}

/** Evaluate policy for one mint against its full sampled history. */
export async function evaluateMint(
  mint: string,
  symbol: string,
): Promise<FiredAlert[]> {
  const rows = (await dbAll(
    `SELECT fetched_at, top_pool_reserve_usd, reserve_mid_usd, price_usd,
            top10_holder_pct, source, endpoint
     FROM evidence WHERE mint = ? ORDER BY fetched_at ASC`,
    [mint],
  )) as unknown as Row[];
  if (rows.length < 2) return [];
  const now = Date.now();
  const fired: FiredAlert[] = [];
  const latest = rows[rows.length - 1];

  // --- reserve drain: latest vs trailing peak ---
  const withReserve = rows.filter((r) => (r.top_pool_reserve_usd ?? 0) > 0);
  if (withReserve.length >= 2 && latest.top_pool_reserve_usd) {
    const peak = withReserve.reduce((a, b) =>
      (b.top_pool_reserve_usd ?? 0) > (a.top_pool_reserve_usd ?? 0) ? b : a,
    );
    const dropPct =
      (1 - latest.top_pool_reserve_usd / (peak.top_pool_reserve_usd as number)) *
      100;
    if (dropPct >= POLICY.drainAmberPct) {
      const severity = dropPct >= POLICY.drainRedPct ? "red" : "amber";
      if (await shouldFire(mint, "reserve-drain", severity, now)) {
        fired.push(
          await insertAlert(
            mint,
            symbol,
            severity,
            "reserve-drain",
            `${symbol} top-pool reserve drained ${dropPct.toFixed(1)}% from its sampled peak: ` +
              `${usd(peak.top_pool_reserve_usd as number)} (${peak.fetched_at}) → ` +
              `${usd(latest.top_pool_reserve_usd)} (${latest.fetched_at}). ` +
              `Exits get more expensive as the pool thins.`,
            {
              policy: `drain >= ${POLICY.drainAmberPct}% amber / >= ${POLICY.drainRedPct}% red vs trailing peak`,
              dropPct: Number(dropPct.toFixed(2)),
              peak: {
                fetchedAt: peak.fetched_at,
                topPoolReserveUsd: peak.top_pool_reserve_usd,
                endpoint: peak.endpoint,
                source: peak.source,
              },
              latest: {
                fetchedAt: latest.fetched_at,
                topPoolReserveUsd: latest.top_pool_reserve_usd,
                endpoint: latest.endpoint,
                source: latest.source,
              },
              samples: withReserve.length,
            },
          ),
        );
      }
    }
  }

  // --- holder concentration move (Analyst-only; nulls never alert) ---
  const withHolders = rows.filter((r) => r.top10_holder_pct !== null);
  if (withHolders.length >= 2) {
    const first = withHolders[0];
    const last = withHolders[withHolders.length - 1];
    const delta = (last.top10_holder_pct as number) - (first.top10_holder_pct as number);
    if (Math.abs(delta) >= POLICY.holderAmberPts) {
      const severity = Math.abs(delta) >= POLICY.holderRedPts ? "red" : "amber";
      if (await shouldFire(mint, "holder-move", severity, now)) {
        fired.push(
          await insertAlert(
            mint,
            symbol,
            severity,
            "holder-move",
            `${symbol} top-10 holder share moved ${delta >= 0 ? "+" : ""}${delta.toFixed(1)} pts: ` +
              `${(first.top10_holder_pct as number).toFixed(1)}% (${first.fetched_at}) → ` +
              `${(last.top10_holder_pct as number).toFixed(1)}% (${last.fetched_at}).`,
            {
              policy: `|delta| >= ${POLICY.holderAmberPts} pts amber / >= ${POLICY.holderRedPts} pts red`,
              deltaPts: Number(delta.toFixed(2)),
              first: { fetchedAt: first.fetched_at, top10Pct: first.top10_holder_pct, endpoint: first.endpoint, source: first.source },
              latest: { fetchedAt: last.fetched_at, top10Pct: last.top10_holder_pct, endpoint: last.endpoint, source: last.source },
            },
          ),
        );
      }
    }
  }

  // --- haircut drift on a reference exit ---
  const withHaircut = rows
    .map((r) => ({ row: r, haircut: refHaircutPct(r.reserve_mid_usd) }))
    .filter((x): x is { row: Row; haircut: number } => x.haircut !== null);
  if (withHaircut.length >= 2) {
    const best = withHaircut.reduce((a, b) => (b.haircut < a.haircut ? b : a));
    const last = withHaircut[withHaircut.length - 1];
    const worsened = last.haircut - best.haircut;
    const crossedRed = haircutLight(last.haircut) === "red" && haircutLight(best.haircut) !== "red";
    if (worsened >= POLICY.haircutAmberPts || crossedRed) {
      const severity =
        worsened >= POLICY.haircutRedPts || crossedRed ? "red" : "amber";
      if (await shouldFire(mint, "haircut-drift", severity, now)) {
        fired.push(
          await insertAlert(
            mint,
            symbol,
            severity,
            "haircut-drift",
            `${symbol} exit haircut on a ${usd(POLICY.referenceExitUsd)} reference sell worsened ` +
              `${best.haircut.toFixed(1)}% (${best.row.fetched_at}) → ${last.haircut.toFixed(1)}% ` +
              `(${last.row.fetched_at}) as pool depth thinned.`,
            {
              policy: `worsening >= ${POLICY.haircutAmberPts} pts amber / >= ${POLICY.haircutRedPts} pts or red-crossing`,
              referenceExitUsd: POLICY.referenceExitUsd,
              best: { fetchedAt: best.row.fetched_at, haircutPct: Number(best.haircut.toFixed(2)), reserveMidUsd: best.row.reserve_mid_usd, endpoint: best.row.endpoint, source: best.row.source },
              latest: { fetchedAt: last.row.fetched_at, haircutPct: Number(last.haircut.toFixed(2)), reserveMidUsd: last.row.reserve_mid_usd, endpoint: last.row.endpoint, source: last.row.source },
            },
          ),
        );
      }
    }
  }

  return fired;
}

/** Evaluate every mint present in the evidence store. */
export async function evaluateAll(): Promise<FiredAlert[]> {
  const mints = await dbAll(`SELECT DISTINCT mint, symbol FROM evidence`);
  const fired: FiredAlert[] = [];
  for (const m of mints) {
    fired.push(...(await evaluateMint(m.mint, m.symbol)));
  }
  return fired;
}

export async function recentAlerts(limit = 20): Promise<any[]> {
  return dbAll(`SELECT * FROM alerts ORDER BY id DESC LIMIT ?`, [limit]);
}

export async function alertsForMint(
  mint: string,
  limit = 10,
): Promise<any[]> {
  return dbAll(`SELECT * FROM alerts WHERE mint = ? ORDER BY id DESC LIMIT ?`, [
    mint,
    limit,
  ]);
}

export async function alertCount(): Promise<number> {
  const row = await dbGet(`SELECT COUNT(*) AS n FROM alerts`);
  return Number(row?.n ?? 0);
}
