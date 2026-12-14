import { NextResponse } from "next/server";
import { ACTION_HEADERS, actionsJsonBody } from "@/lib/action-headers";

// Domain-root actions.json (spec). Same body at /.well-known/actions.json.
export async function GET() {
  return NextResponse.json(actionsJsonBody(), { headers: ACTION_HEADERS });
}
export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: ACTION_HEADERS });
}
