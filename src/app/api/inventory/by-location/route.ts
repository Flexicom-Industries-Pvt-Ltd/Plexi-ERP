import { NextResponse } from "next/server";
import { Module } from "@/generated/prisma";
import { requireApiAuth } from "@/lib/api-auth";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  const authResult = await requireApiAuth({
    module: Module.INVENTORY,
    action: "canRead",
  });
  if (!authResult.ok) return authResult.response;

  try {
    const locations = await db.location.findMany({
      where: { isActive: true },
      orderBy: { name: "asc" },
      include: {
        inventoryItems: {
          where: { isActive: true },
          include: { uom: true, stock: true },
        },
      },
    });

    const unassigned = await db.inventoryItem.findMany({
      where: { isActive: true, locationId: null },
      include: { uom: true, stock: true },
    });

    const groups: {
      locationId: string | null;
      locationName: string;
      locationCode: string;
      locationType: string;
      itemCount: number;
      totalStock: number;
      items: typeof unassigned;
    }[] = locations.map((loc) => ({
      locationId: loc.id,
      locationName: loc.name,
      locationCode: loc.code,
      locationType: loc.type,
      itemCount: loc.inventoryItems.length,
      totalStock: loc.inventoryItems.reduce((sum, item) => sum + item.currentStock, 0),
      items: loc.inventoryItems,
    }));

    if (unassigned.length > 0) {
      groups.push({
        locationId: null as unknown as string,
        locationName: "Unassigned",
        locationCode: "—",
        locationType: "UNASSIGNED",
        itemCount: unassigned.length,
        totalStock: unassigned.reduce((sum, item) => sum + item.currentStock, 0),
        items: unassigned,
      });
    }

    return NextResponse.json(groups);
  } catch (error) {
    console.error("Error fetching location stock:", error);
    return NextResponse.json({ error: "Failed to fetch location stock" }, { status: 500 });
  }
}
