import { NextRequest, NextResponse } from "next/server";
import { Module } from "@/generated/prisma";
import { requireApiAuth } from "@/lib/api-auth";
import { traceRollByNumber, listRecentRolls } from "@/lib/production/roll-trace";

export const dynamic = "force-dynamic";

const ROLL_TRACE_READ_MODULES = [
  Module.ROLL_TRACE,
  Module.PRODUCTION,
  Module.LOOM,
  Module.LAMINATION,
  Module.PRINTING,
  Module.CONVERTEX,
  Module.VALVOMATIC,
];

export async function GET(request: NextRequest) {
  const authResult = await requireApiAuth({
    module: ROLL_TRACE_READ_MODULES,
    action: "canRead",
  });
  if (!authResult.ok) return authResult.response;

  const { searchParams } = new URL(request.url);
  const search = searchParams.get("search");
  const limit = parseInt(searchParams.get("limit") || "25", 10);

  try {
    if (search && search.trim()) {
      const trace = await traceRollByNumber(search.trim());
      return NextResponse.json({ success: true, data: trace });
    }

    const recentRolls = await listRecentRolls(Math.min(limit, 100));
    return NextResponse.json({ success: true, data: { recentRolls } });
  } catch (error: any) {
    console.error("Error fetching roll trace listing:", error);
    return NextResponse.json(
      { error: error.message || "Failed to fetch roll trace data" },
      { status: 500 }
    );
  }
}
