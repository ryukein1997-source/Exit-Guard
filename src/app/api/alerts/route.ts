import { NextResponse } from "next/server";
import { alertCount, recentAlerts } from "@/lib/alerts";
import { POLICY } from "@/lib/alerts";

// Agent alert ledger: every alert cites the evidence rows behind it.
export async function GET() {
  return NextResponse.json({
    totalAlerts: alertCount(),
    policy: POLICY,
    alerts: recentAlerts(20).map((a: any) => ({
      ...a,
      evidence: JSON.parse(a.evidence_json),
    })),
  });
}
