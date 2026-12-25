import { NextRequest, NextResponse } from "next/server";
import { requireValvomaticApiPermission } from "@/lib/valvomatic/permissions";
import { loadConversionProductionStock } from "@/lib/production/conversion-stock-server";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(request: NextRequest) {
  const authResult = await requireValvomaticApiPermission("canRead");
  if (!authResult.ok) {
    return NextResponse.json({ error: authResult.error }, { status: authResult.status });
  }

  try {
    const { searchParams } = new URL(request.url);
    const data = await loadConversionProductionStock("VALVOMATIC", searchParams);
    return NextResponse.json(data);
  } catch (error: any) {
    console.error("GET /api/production/valvomatic/stock error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to load Valvomatic Production Stock" },
      { status: 500 }
    );
  }
}
