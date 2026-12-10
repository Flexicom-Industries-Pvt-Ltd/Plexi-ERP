import { NextResponse } from "next/server";
import { Module } from "@/generated/prisma";
import { db } from "@/lib/db";
import { requireApiAuth } from "@/lib/api-auth";
import { logEvent } from "@/lib/logging";

const CONFIG_KEY = "PRODUCTION_ENABLE_DAY_NIGHT_SHIFT";

const SHIFT_CONFIG_READ_MODULES = [
  Module.SETTINGS,
  Module.PRODUCTION,
  Module.TAPE_PLANT,
  Module.LOOM,
  Module.LAMINATION,
  Module.PRINTING,
  Module.CONVERTEX,
  Module.VALVOMATIC,
  Module.RECYCLING_PLANT,
  Module.HR,
  Module.DATA_CENTRE,
];

export async function GET() {
  const authResult = await requireApiAuth({
    module: SHIFT_CONFIG_READ_MODULES,
    action: "canRead",
  });
  if (!authResult.ok) return authResult.response;

  try {
    const config = await db.configParameter.findUnique({
      where: { key: CONFIG_KEY },
    });

    // Default to true (standard for continuous plastic processing plants)
    const allowDayNight = config ? config.value === "true" || config.value === "1" : true;

    return NextResponse.json({
      success: true,
      allowDayNight,
      description: config?.description || "Enables 24-Hour (Day+Night) continuous shift in production modules",
    });
  } catch (error: any) {
    console.error("GET production-shifts-config error:", error);
    return NextResponse.json({ error: error.message || "Failed to load config" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const authResult = await requireApiAuth({
    module: Module.SETTINGS,
    action: "canWrite",
  });
  if (!authResult.ok) return authResult.response;
  const user = authResult.user as any;

  try {
    const body = await request.json();
    const allowDayNight = Boolean(body.allowDayNight);

    const updated = await db.configParameter.upsert({
      where: { key: CONFIG_KEY },
      update: {
        value: String(allowDayNight),
        updatedBy: user.email || user.name || "Admin",
      },
      create: {
        key: CONFIG_KEY,
        value: String(allowDayNight),
        description: "Enables 24-Hour (Day+Night) continuous shift in production modules",
        isSystem: true,
        updatedBy: user.email || user.name || "Admin",
      },
    });

    await logEvent({
      module: "SETTINGS",
      severity: "INFO",
      action: `${allowDayNight ? "Enabled" : "Disabled"} 24-Hour (Day+Night) Combined Shift in Production Master Settings`,
      userId: user.id || user.email || "system",
      payload: { allowDayNight, configId: updated.id, userName: user.name || "Admin" },
    });

    return NextResponse.json({
      success: true,
      allowDayNight,
      message: `24-Hour (Day+Night) shift provision successfully ${allowDayNight ? "enabled" : "disabled"}.`,
    });
  } catch (error: any) {
    console.error("POST production-shifts-config error:", error);
    return NextResponse.json({ error: error.message || "Failed to update config" }, { status: 500 });
  }
}
