import { createClient, type Client } from "@libsql/client";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

// Evidence store, one async interface over two backends:
//   production: Turso/libsql when TURSO_DATABASE_URL + TURSO_AUTH_TOKEN
//               are set (Vercel env) — durable across serverless instances.
//   local dev:  sqlite file via node:sqlite (zero native deps); the local
//               evidence loop keeps writing data/evidence.db exactly as
//               before, just through awaited helpers.
// Same schema either way. The agent self-samples reserves every check
// because no historical-reserve endpoint exists — this table IS the
// autonomous-loop evidence story.

const DB_PATH =
  process.env.EVIDENCE_DB_PATH ??
  // Vercel's filesystem is read-only outside /tmp.
  (process.env.VERCEL
    ? "/tmp/exitguard-evidence.db"
    : join(process.cwd(), "data", "evidence.db"));

export type DbArg = string | number | null;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS checks (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     started_at TEXT NOT NULL,
     finished_at TEXT,
     trigger TEXT NOT NULL,
     tokens_checked INTEGER NOT NULL DEFAULT 0,
     errors TEXT
   )`,
  `CREATE TABLE IF NOT EXISTS evidence (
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
   )`,
  `CREATE INDEX IF NOT EXISTS idx_evidence_mint_time
     ON evidence(mint, fetched_at)`,
  `CREATE TABLE IF NOT EXISTS alerts (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     created_at TEXT NOT NULL,
     mint TEXT NOT NULL,
     symbol TEXT NOT NULL,
     severity TEXT NOT NULL,
     kind TEXT NOT NULL,
     message TEXT NOT NULL,
     evidence_json TEXT NOT NULL,
     action_url TEXT
   )`,
];

export function dbBackend(): "turso" | "sqlite" {
  return process.env.TURSO_DATABASE_URL && process.env.TURSO_AUTH_TOKEN
    ? "turso"
    : "sqlite";
}

interface Executor {
  all(sql: string, args: DbArg[]): Promise<any[]>;
  run(
    sql: string,
    args: DbArg[],
  ): Promise<{ lastInsertRowid: number; rowsAffected: number }>;
  batch(statements: { sql: string; args: DbArg[] }[]): Promise<void>;
}

// libsql may hand back bigint for INTEGER columns; callers (and JSON)
// expect plain numbers.
function normalizeValue(v: unknown): unknown {
  return typeof v === "bigint" ? Number(v) : v;
}

function tursoExecutor(): Executor {
  const client: Client = createClient({
    url: process.env.TURSO_DATABASE_URL as string,
    authToken: process.env.TURSO_AUTH_TOKEN as string,
  });
  return {
    async all(sql, args) {
      const rs = await client.execute({ sql, args });
      return rs.rows.map((row) =>
        Object.fromEntries(
          rs.columns.map((c) => [c, normalizeValue(row[c])]),
        ),
      );
    },
    async run(sql, args) {
      const rs = await client.execute({ sql, args });
      return {
        lastInsertRowid: Number(rs.lastInsertRowid ?? 0),
        rowsAffected: rs.rowsAffected,
      };
    },
    async batch(statements) {
      await client.batch(
        statements.map((s) => ({ sql: s.sql, args: s.args })),
        "write",
      );
    },
  };
}

function sqliteExecutor(): Executor {
  let db: DatabaseSync;
  try {
    mkdirSync(dirname(DB_PATH), { recursive: true });
    db = new DatabaseSync(DB_PATH);
  } catch {
    // Serverless filesystems are read-only outside /tmp. If Turso env is
    // missing in production, fall back there so routes degrade to an
    // ephemeral store instead of 500ing.
    db = new DatabaseSync("/tmp/exitguard-evidence.db");
  }
  db.exec(SCHEMA.join(";\n") + ";");
  return {
    async all(sql, args) {
      const rows = db.prepare(sql).all(...args) as Record<string, unknown>[];
      return rows.map((row) =>
        Object.fromEntries(
          Object.entries(row).map(([k, v]) => [k, normalizeValue(v)]),
        ),
      );
    },
    async run(sql, args) {
      const info = db.prepare(sql).run(...args);
      return {
        lastInsertRowid: Number(info.lastInsertRowid),
        rowsAffected: Number(info.changes),
      };
    },
    async batch(statements) {
      db.exec("BEGIN");
      try {
        for (const s of statements) db.prepare(s.sql).run(...s.args);
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  };
}

let ready: Promise<Executor> | null = null;

function executor(): Promise<Executor> {
  if (!ready) {
    ready = (async () => {
      if (dbBackend() === "turso") {
        const ex = tursoExecutor();
        await ex.batch(SCHEMA.map((sql) => ({ sql, args: [] })));
        return ex;
      }
      return sqliteExecutor();
    })();
    // A failed init (e.g. Turso unreachable) must not poison the process:
    // clear the cache so the next request retries instead of failing
    // forever on a rejected promise.
    ready.catch(() => {
      ready = null;
    });
  }
  return ready;
}

export async function dbAll<T = any>(
  sql: string,
  args: DbArg[] = [],
): Promise<T[]> {
  return (await executor()).all(sql, args) as Promise<T[]>;
}

export async function dbGet<T = any>(
  sql: string,
  args: DbArg[] = [],
): Promise<T | undefined> {
  const rows = await dbAll<T>(sql, args);
  return rows[0];
}

export async function dbRun(
  sql: string,
  args: DbArg[] = [],
): Promise<{ lastInsertRowid: number; rowsAffected: number }> {
  return (await executor()).run(sql, args);
}

export async function dbBatch(
  statements: { sql: string; args: DbArg[] }[],
): Promise<void> {
  if (statements.length === 0) return;
  return (await executor()).batch(statements);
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

export async function recentEvidence(limit = 50): Promise<any[]> {
  return dbAll(
    `SELECT * FROM evidence ORDER BY fetched_at DESC, id DESC LIMIT ?`,
    [limit],
  );
}

export async function evidenceCount(): Promise<number> {
  const row = await dbGet(`SELECT COUNT(*) AS n FROM evidence`);
  return Number(row?.n ?? 0);
}

export async function reserveHistory(
  mint: string,
  limit = 200,
): Promise<any[]> {
  return dbAll(
    `SELECT fetched_at, top_pool_reserve_usd, reserve_mid_usd, price_usd
     FROM evidence WHERE mint = ? ORDER BY fetched_at DESC LIMIT ?`,
    [mint, limit],
  );
}
