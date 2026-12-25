import { NextRequest, NextResponse } from "next/server";
import { requireConvertexApiPermission } from "@/lib/convertex/permissions";
import { loadConversionProductionStock } from "@/lib/production/conversion-stock-server";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(request: NextRequest) {
  const authResult = await requireConvertexApiPermission("canRead");
  if (!authResult.ok) {
    return NextResponse.json({ error: authResult.error }, { status: authResult.status });
  }

  try {
    const { searchParams } = new URL(request.url);
    const data = await loadConversionProductionStock("CONVERTEX", searchParams);
    return NextResponse.json(data);
  } catch (error: any) {
    console.error("GET /api/production/convertex/stock error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to load Convertex Production Stock" },
      { status: 500 }
    );
  }
}
