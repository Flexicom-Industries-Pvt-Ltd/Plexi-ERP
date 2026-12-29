import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireApiAuth, isSuperAdminRole } from "@/lib/api-auth";
import {
  classifyDeviceFromRequest,
  resolveInitialAccessStatus,
} from "@/lib/devices/device-classifier";
import { logEvent } from "@/lib/logging";

export const DEVICE_TOKEN_COOKIE = "plexi_device_token";

async function getGovernanceConfig() {
  return db.deviceGovernanceConfig.upsert({
    where: { id: "singleton" },
    create: { id: "singleton" },
    update: {},
  });
}

export async function POST(req: NextRequest) {
  const authResult = await requireApiAuth();
  if (!authResult.ok) return authResult.response;

  try {
    const body = await req.json().catch(() => ({}));
    const cookieToken = req.cookies.get(DEVICE_TOKEN_COOKIE)?.value;
    const headerToken = req.headers.get("x-device-token");
    const bodyToken = typeof body?.deviceToken === "string" ? body.deviceToken.trim() : "";

    const rawToken = bodyToken || headerToken || cookieToken || "";
    const deviceToken = rawToken.length >= 12 ? rawToken.slice(0, 128) : crypto.randomUUID();

    const userAgent = req.headers.get("user-agent");
    const ip =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      null;

    const classification = classifyDeviceFromRequest({
      userAgent,
      runtimeHint: body?.runtimeHint,
      screenWidth: body?.screenWidth,
      screenHeight: body?.screenHeight,
      platformHint: body?.platformHint,
      modelHint: body?.modelHint,
    });

    const config = await getGovernanceConfig();
    const user = authResult.user;
    const userRole = user.role || "USER";
    const isSuperAdmin = isSuperAdminRole(userRole);

    const existing = await db.registeredDevice.findUnique({
      where: { deviceToken },
    });

    let device;
    if (!existing) {
      const initialStatus = resolveInitialAccessStatus({
        deviceClass: classification.deviceClass,
        userRole,
        config,
      });

      device = await db.registeredDevice.create({
        data: {
          deviceToken,
          name: classification.suggestedName,
          deviceClass: classification.deviceClass,
          runtime: classification.runtime,
          platform: classification.platform,
          browserOrApp: classification.browserOrApp,
          userAgent: userAgent ? userAgent.slice(0, 500) : null,
          screenInfo:
            body?.screenWidth && body?.screenHeight
              ? `${body.screenWidth}x${body.screenHeight}`
              : null,
          appVersion:
            typeof body?.appVersion === "string" ? body.appVersion.slice(0, 40) : null,
          accessStatus: initialStatus,
          kioskLocked: false,
          lastUserId: user.id || null,
          lastUserEmail: user.email || null,
          lastUserName: user.name || null,
          lastUserRole: userRole,
          lastIp: ip,
          lastSeenAt: new Date(),
          approvedBy: initialStatus === "APPROVED" ? "AUTO_POLICY" : null,
          approvedAt: initialStatus === "APPROVED" ? new Date() : null,
        },
      });

      await logEvent({
        userId: user.id,
        module: "SETTINGS",
        severity: initialStatus === "PENDING" ? "SECURITY" : "INFO",
        action: "Device Registered",
        payload: {
          deviceId: device.id,
          deviceClass: device.deviceClass,
          runtime: device.runtime,
          accessStatus: device.accessStatus,
          name: device.name,
        },
        ip,
        userAgent,
        httpMethod: "POST",
        url: "/api/devices/heartbeat",
      }).catch(() => {});
    } else {
      // If a Superadmin logs into a pending device, auto-approve cleanly
      const shouldAutoApprove =
        isSuperAdmin && existing.accessStatus === "PENDING";

      device = await db.registeredDevice.update({
        where: { id: existing.id },
        data: {
          deviceClass: classification.deviceClass,
          runtime: classification.runtime,
          platform: classification.platform,
          browserOrApp: classification.browserOrApp,
          userAgent: userAgent ? userAgent.slice(0, 500) : existing.userAgent,
          screenInfo:
            body?.screenWidth && body?.screenHeight
              ? `${body.screenWidth}x${body.screenHeight}`
              : existing.screenInfo,
          appVersion:
            typeof body?.appVersion === "string"
              ? body.appVersion.slice(0, 40)
              : existing.appVersion,
          lastUserId: user.id || existing.lastUserId,
          lastUserEmail: user.email || existing.lastUserEmail,
          lastUserName: user.name || existing.lastUserName,
          lastUserRole: userRole,
          lastIp: ip || existing.lastIp,
          lastSeenAt: new Date(),
          ...(shouldAutoApprove
            ? {
                accessStatus: "APPROVED",
                approvedBy: user.email || "SUPERADMIN_AUTO",
                approvedAt: new Date(),
              }
            : {}),
        },
      });
    }

    const blockedByApkPolicy =
      config.requireAndroidApk &&
      (device.deviceClass === "PHONE" || device.deviceClass === "TABLET") &&
      device.runtime !== "ANDROID_APK" &&
      !isSuperAdmin &&
      /Android/i.test(userAgent || "");

    const res = NextResponse.json({
      id: device.id,
      deviceToken: device.deviceToken,
      name: device.name,
      deviceClass: device.deviceClass,
      runtime: device.runtime,
      accessStatus: device.accessStatus,
      kioskLocked: device.kioskLocked,
      requireAndroidApk: config.requireAndroidApk,
      blockedByApkPolicy,
      isSuperAdmin,
    });

    res.cookies.set(DEVICE_TOKEN_COOKIE, device.deviceToken, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 24 * 365 * 5,
    });

    return res;
  } catch (err: any) {
    console.error("Device heartbeat error:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to process device heartbeat" },
      { status: 500 }
    );
  }
}
