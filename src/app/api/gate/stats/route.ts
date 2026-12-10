import { NextResponse } from "next/server";
import { Module } from "@/generated/prisma";
import { requireApiAuth } from "@/lib/api-auth";
import { getGateStats } from "@/lib/gate/get-gate-stats";

export const dynamic = "force-dynamic";

export async function GET() {
  const authResult = await requireApiAuth({
    module: Module.SECURITY_GATE,
    action: "canRead",
  });
  if (!authResult.ok) return authResult.response;

  try {
    const stats = await getGateStats();
    return NextResponse.json(stats);
  } catch (error) {
    console.error("Error fetching gate stats:", error);
    return NextResponse.json({ error: "Failed to fetch gate stats" }, { status: 500 });
  }
}

