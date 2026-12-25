import { NextRequest, NextResponse } from "next/server";
import { requireValvomaticApiPermission } from "@/lib/valvomatic/permissions";
import { loadAvailableConversionRolls } from "@/lib/production/conversion-available-rolls";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(request: NextRequest) {
  const authResult = await requireValvomaticApiPermission("canRead");
  if (!authResult.ok) {
    return NextResponse.json({ error: authResult.error }, { status: authResult.status });
  }

  const { searchParams } = new URL(request.url);
  const search = searchParams.get("search") || "";
  const limit = Number(searchParams.get("limit")) || 400;

  try {
    const rolls = await loadAvailableConversionRolls({ search, limit });
    return NextResponse.json({ success: true, rolls });
  } catch (error: any) {
    console.error("GET /api/production/valvomatic/available-rolls error:", error);
    return NextResponse.json(
      { error: "Failed to fetch available rolls for Valvomatic" },
      { status: 500 }
    );
  }
}
