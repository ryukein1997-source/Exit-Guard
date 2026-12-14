import { NextResponse } from "next/server";
import { alertCount, recentAlerts } from "@/lib/alerts";
import { evidenceCount, recentEvidence } from "@/lib/db";

// Agent ledger feed: latest cited evidence rows + alerts from scheduled
// checks. The loop writes both; this endpoint only reads.
export async function GET() {
  return NextResponse.json({
    totalRows: evidenceCount(),
    rows: recentEvidence(50),
    totalAlerts: alertCount(),
    alerts: recentAlerts(10).map((a: any) => ({
      ...a,
      evidence: JSON.parse(a.evidence_json),
    })),
  });
}
