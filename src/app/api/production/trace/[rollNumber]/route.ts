import { NextRequest, NextResponse } from "next/server";
import { Module } from "@/generated/prisma";
import { requireApiAuth } from "@/lib/api-auth";
import { traceRollByNumber } from "@/lib/production/roll-trace";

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

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ rollNumber: string }> }
) {
  const authResult = await requireApiAuth({
    module: ROLL_TRACE_READ_MODULES,
    action: "canRead",
  });
  if (!authResult.ok) return authResult.response;

  const { rollNumber } = await context.params;
  if (!rollNumber) {
    return NextResponse.json({ error: "Roll number parameter is required" }, { status: 400 });
  }

  try {
    const trace = await traceRollByNumber(decodeURIComponent(rollNumber));
    return NextResponse.json({ success: true, data: trace });
  } catch (error: any) {
    console.error("Error tracing roll:", error);
    return NextResponse.json(
      { error: error.message || "Failed to trace roll" },
      { status: 500 }
    );
  }
}
