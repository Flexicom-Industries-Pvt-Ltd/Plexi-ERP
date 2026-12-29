import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { DEVICE_TOKEN_COOKIE } from "../heartbeat/route";

/**
 * Lightweight policy polling endpoint for native wrappers (Android Kiosk APK & Windows Electron).
 * Never exposes sensitive data or PIN values.
 */
export async function GET(req: NextRequest) {
  try {
    const token =
      req.nextUrl.searchParams.get("token")?.trim() ||
      req.headers.get("x-device-token")?.trim() ||
      req.cookies.get(DEVICE_TOKEN_COOKIE)?.value?.trim() ||
      "";

    const config = await db.deviceGovernanceConfig.upsert({
      where: { id: "singleton" },
      create: { id: "singleton" },
      update: {},
    });

    if (!token) {
      return NextResponse.json({
        found: false,
        accessStatus: "PENDING",
        kioskLocked: false,
        requireAndroidApk: config.requireAndroidApk,
      });
    }

    const device = await db.registeredDevice.findUnique({
      where: { deviceToken: token },
      select: {
        id: true,
        name: true,
        deviceClass: true,
        runtime: true,
        accessStatus: true,
        kioskLocked: true,
      },
    });

    if (!device) {
      return NextResponse.json({
        found: false,
        accessStatus: "PENDING",
        kioskLocked: false,
        requireAndroidApk: config.requireAndroidApk,
      });
    }

    return NextResponse.json({
      found: true,
      id: device.id,
      name: device.name,
      deviceClass: device.deviceClass,
      runtime: device.runtime,
      accessStatus: device.accessStatus,
      kioskLocked: device.kioskLocked,
      requireAndroidApk: config.requireAndroidApk,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Policy lookup failed" },
      { status: 500 }
    );
  }
}
