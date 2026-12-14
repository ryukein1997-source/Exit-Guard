import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

// Evidence store. Local dev: sqlite file via node:sqlite (zero native deps).
// Production: Turso/libsql with the same schema (swap this module only).
// The agent self-samples reserves every check because no historical-reserve
// endpoint exists — this table IS the autonomous-loop evidence story.

const DB_PATH =
  process.env.EVIDENCE_DB_PATH ?? join(process.cwd(), "data", "evidence.db");

let db: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (db) return db;
  mkdirSync(dirname(DB_PATH), { recursive: true });
  db = new DatabaseSync(DB_PATH);
  db.exec(`
    CREATE TABLE IF NOT EXISTS checks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      started_at TEXT NOT NULL,
      finished_at TEXT,
      trigger TEXT NOT NULL,
      tokens_checked INTEGER NOT NULL DEFAULT 0,
      errors TEXT
    );
    CREATE TABLE IF NOT EXISTS evidence (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      check_id INTEGER NOT NULL REFERENCES checks(id),
      fetched_at TEXT NOT NULL,
      mint TEXT NOT NULL,
      symbol TEXT NOT NULL,
      price_usd REAL,
      total_reserve_one_sided_usd REAL,
      top_pool TEXT,
      top_pool_dex TEXT,
      top_pool_reserve_usd REAL,
      reserve_mid_usd REAL,
      price_change_h1 REAL,
      price_change_h24 REAL,
      volume_h24_usd REAL,
      top10_holder_pct REAL,
      source TEXT NOT NULL,
      endpoint TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_evidence_mint_time
      ON evidence(mint, fetched_at);
    CREATE TABLE IF NOT EXISTS alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at TEXT NOT NULL,
      mint TEXT NOT NULL,
      symbol TEXT NOT NULL,
      severity TEXT NOT NULL,
      kind TEXT NOT NULL,
      message TEXT NOT NULL,
      evidence_json TEXT NOT NULL,
      action_url TEXT
    );
  `);
  return db;
}

export interface EvidenceRow {
  fetchedAt: string;
  mint: string;
  symbol: string;
  priceUsd: number | null;
  totalReserveOneSidedUsd: number | null;
  topPool: string | null;
  topPoolDex: string | null;
  topPoolReserveUsd: number | null;
  reserveMidUsd: number | null;
  priceChangeH1: number | null;
  priceChangeH24: number | null;
  volumeH24Usd: number | null;
  top10HolderPct: number | null;
  source: string;
  endpoint: string;
}

export function recentEvidence(limit = 50): any[] {
  return getDb()
    .prepare(
      `SELECT * FROM evidence ORDER BY fetched_at DESC, id DESC LIMIT ?`,
    )
    .all(limit) as any[];
}

export function evidenceCount(): number {
  const row = getDb()
    .prepare(`SELECT COUNT(*) AS n FROM evidence`)
    .get() as any;
  return row.n as number;
}

export function reserveHistory(mint: string, limit = 200): any[] {
  return getDb()
    .prepare(
      `SELECT fetched_at, top_pool_reserve_usd, reserve_mid_usd, price_usd
       FROM evidence WHERE mint = ? ORDER BY fetched_at DESC LIMIT ?`,
    )
    .all(mint, limit) as any[];
}
