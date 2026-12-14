// Seed the production Turso store from the local evidence loop's sqlite
// file (data/evidence.db), preserving row ids so evidence.check_id keeps
// pointing at the right checks row.
//
//   node --experimental-strip-types scripts/seed-turso.ts [--force] [--dry-run]
//
// Run from app/. Needs TURSO_DATABASE_URL + TURSO_AUTH_TOKEN in the env
// (export them in your shell; never paste them into chat). Without them —
// or with --dry-run — it only prints what it would copy and exits 0.
// Idempotent-ish: if the target already has evidence rows it skips unless
// --force; inserts are INSERT OR IGNORE on the preserved ids, so a
// re-run adds only rows the target is missing. Prints counts only,
// never env values.
import { DatabaseSync } from "node:sqlite";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { dbAll, dbBatch, dbBackend, type DbArg } from "../src/lib/db.ts";

const force = process.argv.includes("--force");
const dryRun = process.argv.includes("--dry-run");

const DB_PATH =
  process.env.EVIDENCE_DB_PATH ?? join(process.cwd(), "data", "evidence.db");

const TABLES: { name: string; columns: string[] }[] = [
  {
    name: "checks",
    columns: [
      "id",
      "started_at",
      "finished_at",
      "trigger",
      "tokens_checked",
      "errors",
    ],
  },
  {
    name: "evidence",
    columns: [
      "id",
      "check_id",
      "fetched_at",
      "mint",
      "symbol",
      "price_usd",
      "total_reserve_one_sided_usd",
      "top_pool",
      "top_pool_dex",
      "top_pool_reserve_usd",
      "reserve_mid_usd",
      "price_change_h1",
      "price_change_h24",
      "volume_h24_usd",
      "top10_holder_pct",
      "source",
      "endpoint",
    ],
  },
  {
    name: "alerts",
    columns: [
      "id",
      "created_at",
      "mint",
      "symbol",
      "severity",
      "kind",
      "message",
      "evidence_json",
      "action_url",
    ],
  },
];

if (!existsSync(DB_PATH)) {
  console.error(`local evidence db not found at ${DB_PATH}`);
  process.exit(1);
}

// Read-only: seeding must never modify the loop's store.
const local = new DatabaseSync(DB_PATH, { readOnly: true });
const localRows = new Map<string, Record<string, unknown>[]>();
for (const t of TABLES) {
  const rows = local
    .prepare(`SELECT ${t.columns.join(", ")} FROM ${t.name} ORDER BY id ASC`)
    .all() as Record<string, unknown>[];
  localRows.set(t.name, rows);
  console.log(`local ${t.name}: ${rows.length} row(s)`);
}
local.close();

if (dryRun || dbBackend() !== "turso") {
  console.log(
    dryRun
      ? "dry-run: would copy the rows above into Turso (ids preserved, INSERT OR IGNORE). Nothing written."
      : "TURSO_DATABASE_URL / TURSO_AUTH_TOKEN not set: would copy the rows above into Turso (ids preserved, INSERT OR IGNORE). Nothing written.",
  );
  process.exit(0);
}

const existing = await dbAll(`SELECT COUNT(*) AS n FROM evidence`);
const existingCount = Number(existing[0]?.n ?? 0);
console.log(`target evidence rows before seed: ${existingCount}`);
if (existingCount > 0 && !force) {
  console.log("target already has evidence; skipping (pass --force to merge missing rows).");
  process.exit(0);
}

const CHUNK = 100;
for (const t of TABLES) {
  const rows = localRows.get(t.name) ?? [];
  const sql =
    `INSERT OR IGNORE INTO ${t.name} (${t.columns.join(", ")}) ` +
    `VALUES (${t.columns.map(() => "?").join(", ")})`;
  for (let i = 0; i < rows.length; i += CHUNK) {
    await dbBatch(
      rows.slice(i, i + CHUNK).map((row) => ({
        sql,
        args: t.columns.map((c) => {
          const v = row[c];
          return (typeof v === "bigint" ? Number(v) : v) as DbArg;
        }),
      })),
    );
  }
  const after = await dbAll(`SELECT COUNT(*) AS n FROM ${t.name}`);
  console.log(`target ${t.name}: ${Number(after[0]?.n ?? 0)} row(s) after seed`);
}
console.log("seed complete.");
