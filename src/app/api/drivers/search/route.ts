import { NextRequest, NextResponse } from "next/server";
import { Module } from "@/generated/prisma";
import { db } from "@/lib/db";
import { requireApiAuth } from "@/lib/api-auth";

export async function GET(req: NextRequest) {
  try {
    const authResult = await requireApiAuth({
      module: [Module.SECURITY_GATE, Module.DATA_CENTRE],
      action: "canRead",
    });
    if (!authResult.ok) return authResult.response;

    const { searchParams } = new URL(req.url);
    const query = searchParams.get("q");

    if (!query || query.length < 2) {
      return NextResponse.json([]);
    }

    const drivers = await db.driver.findMany({
      where: {
        phone: {
          startsWith: query,
        },
        isActive: true,
      },
      take: 10,
      orderBy: {
        name: 'asc'
      }
    });

    return NextResponse.json(drivers);
  } catch (error) {
    console.error("[DRIVER_SEARCH_ERROR]", error);
    return NextResponse.json(
      { error: "Failed to search drivers" },
      { status: 500 }
    );
  }
}
