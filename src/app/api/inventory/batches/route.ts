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

  const { searchParams } = new URL(request.url);
  const itemId = searchParams.get("itemId");

  try {
    const batches = await db.inventoryBatch.findMany({
      where: itemId ? { itemId, quantity: { gt: 0 } } : { quantity: { gt: 0 } },
      orderBy: { receivedAt: "desc" },
      include: {
        item: { include: { uom: true } },
        location: true,
      },
      take: 200,
    });

    return NextResponse.json(batches);
  } catch (error) {
    console.error("Error fetching inventory batches:", error);
    return NextResponse.json({ error: "Failed to fetch batches" }, { status: 500 });
  }
}
