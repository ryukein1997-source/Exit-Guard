import { NextResponse } from "next/server";
import { alertCount, recentAlerts } from "@/lib/alerts";
import { evidenceCount, recentEvidence } from "@/lib/db";

// Agent ledger feed: latest cited evidence rows + alerts from scheduled
// checks. The loop writes both; this endpoint only reads. If the store
// (Turso in production) is unreachable, degrade to an empty ledger with
// an error note at HTTP 200 — the homepage renders either way.
export async function GET() {
  try {
    const [totalRows, rows, totalAlerts, alerts] = await Promise.all([
      evidenceCount(),
      recentEvidence(50),
      alertCount(),
      recentAlerts(10),
    ]);
    return NextResponse.json({
      totalRows,
      rows,
      totalAlerts,
      alerts: alerts.map((a: any) => ({
        ...a,
        evidence: safeParse(a.evidence_json),
      })),
    });
  } catch (e) {
    return NextResponse.json({
      totalRows: 0,
      rows: [],
      totalAlerts: 0,
      alerts: [],
      error: `evidence store unavailable: ${e instanceof Error ? e.message : String(e)}`,
    });
  }
}

function safeParse(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}
