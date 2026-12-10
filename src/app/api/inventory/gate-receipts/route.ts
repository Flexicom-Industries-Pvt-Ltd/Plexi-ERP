import { NextRequest, NextResponse } from "next/server";
import { Module } from "@/generated/prisma";
import { requireApiAuth } from "@/lib/api-auth";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const authResult = await requireApiAuth({
    module: Module.INVENTORY,
    action: "canRead",
  });
  if (!authResult.ok) return authResult.response;

  try {
    const { searchParams } = new URL(request.url);
    const limitParam = searchParams.get("limit");
    const take = limitParam ? Math.min(200, Math.max(1, parseInt(limitParam, 10))) : 100;

    // Fetch Gate Entries that are either UNLOADING or COMPLETED, have purpose LOADING/UNLOADING, 
    // and have stock details that have NOT been synced to inventory yet (actualQuantity is null).
    const entries = await db.gateEntry.findMany({
      where: {
        status: { in: ["UNLOADING", "COMPLETED", "GATE_OUT"] },
        stockDetails: {
          some: {
            actualQuantity: null,
          },
        },
      },
      take,
      orderBy: { arrivalTime: "desc" },
      include: {
        stockDetails: {
          include: {
            stock: { include: { uom: true } },
          },
        },
      },
    });
    
    return NextResponse.json(entries);
  } catch (error) {
    console.error("Error fetching pending gate receipts:", error);
    return NextResponse.json({ error: "Failed to fetch pending gate receipts" }, { status: 500 });
  }
}
