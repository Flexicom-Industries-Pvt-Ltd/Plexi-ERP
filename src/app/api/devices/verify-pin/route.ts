import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { DEVICE_TOKEN_COOKIE } from "../heartbeat/route";
import { logEvent } from "@/lib/logging";

/**
 * Verifies the emergency Superadmin Kiosk Unlock PIN for an Android APK or Electron device.
 * If valid and `unlockInDb: true`, optionally clears kioskLocked in DB so it stays unlocked.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const pin = typeof body?.pin === "string" ? body.pin.trim() : "";
    const unlockInDb = body?.unlockInDb !== false;
    const token =
      (typeof body?.deviceToken === "string" ? body.deviceToken.trim() : "") ||
      req.headers.get("x-device-token")?.trim() ||
      req.cookies.get(DEVICE_TOKEN_COOKIE)?.value?.trim() ||
      "";

    if (!pin) {
      return NextResponse.json({ valid: false, error: "PIN is required" }, { status: 400 });
    }

    const config = await db.deviceGovernanceConfig.upsert({
      where: { id: "singleton" },
      create: { id: "singleton" },
      update: {},
    });

    const isValid = pin === config.emergencyUnlockPin;
    if (!isValid) {
      await logEvent({
        module: "SETTINGS",
        severity: "SECURITY",
        action: "Device Kiosk PIN Failed",
        payload: { deviceTokenPrefix: token ? token.slice(0, 8) : null },
        ip: req.headers.get("x-forwarded-for") || req.headers.get("x-real-ip") || null,
        userAgent: req.headers.get("user-agent") || null,
        httpMethod: "POST",
        url: "/api/devices/verify-pin",
      }).catch(() => {});

      return NextResponse.json({ valid: false, error: "Invalid emergency PIN" }, { status: 403 });
    }

    if (unlockInDb && token) {
      await db.registeredDevice
        .update({
          where: { deviceToken: token },
          data: { kioskLocked: false },
        })
        .catch(() => {});
    }

    await logEvent({
      module: "SETTINGS",
      severity: "NOTICE",
      action: "Device Kiosk Unlocked via Emergency PIN",
      payload: { deviceTokenPrefix: token ? token.slice(0, 8) : null },
      ip: req.headers.get("x-forwarded-for") || req.headers.get("x-real-ip") || null,
      userAgent: req.headers.get("user-agent") || null,
      httpMethod: "POST",
      url: "/api/devices/verify-pin",
    }).catch(() => {});

    return NextResponse.json({ valid: true, unlocked: unlockInDb });
  } catch (err: any) {
    return NextResponse.json(
      { valid: false, error: err?.message || "PIN verification failed" },
      { status: 500 }
    );
  }
}
