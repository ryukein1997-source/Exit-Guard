import { NextResponse } from "next/server";
import { alertCount, recentAlerts, POLICY } from "@/lib/alerts";

// Agent alert ledger: every alert cites the evidence rows behind it.
// Degrades to an empty ledger at HTTP 200 if the store is unreachable.
export async function GET() {
  try {
    const [totalAlerts, alerts] = await Promise.all([
      alertCount(),
      recentAlerts(20),
    ]);
    return NextResponse.json({
      totalAlerts,
      policy: POLICY,
      alerts: alerts.map((a: any) => ({
        ...a,
        evidence: safeParse(a.evidence_json),
      })),
    });
  } catch (e) {
    return NextResponse.json({
      totalAlerts: 0,
      policy: POLICY,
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
