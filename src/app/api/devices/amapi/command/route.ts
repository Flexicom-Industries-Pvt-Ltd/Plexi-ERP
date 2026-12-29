import { NextRequest } from "next/server";
import { z } from "zod";
import { Module } from "@/generated/prisma";
import { db } from "@/lib/db";
import { apiError, apiSuccess } from "@/lib/api-response";
import { isSuperAdminRole, requireApiAuth } from "@/lib/api-auth";
import { logEvent } from "@/lib/logging";
import {
  issueAmapiDeviceCommand,
  resolveAmapiCredentials,
} from "@/lib/devices/amapi-client";

const CommandSchema = z.object({
  deviceId: z.string().min(1),
  type: z.enum(["REBOOT"]),
});

export async function POST(req: NextRequest) {
  const auth = await requireApiAuth({ module: Module.SETTINGS, action: "canUpdate" });
  if (!auth.ok) return auth.response;
  if (!isSuperAdminRole(auth.user.role)) {
    return apiError("Only Superadmins can issue remote tablet commands", 403);
  }

  try {
    const body = await req.json().catch(() => null);
    const parsed = CommandSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(parsed.error.issues[0]?.message || "Invalid command request", 400);
    }

    const [device, config] = await Promise.all([
      db.registeredDevice.findUnique({ where: { id: parsed.data.deviceId } }),
      db.deviceGovernanceConfig.findUnique({ where: { id: "singleton" } }),
    ]);

    if (!device) return apiError("Device not found", 404);
    if (!device.amapiDeviceName) {
      return apiError("This device is not enrolled via Android Enterprise (AMAPI)", 400);
    }

    const resolved = resolveAmapiCredentials(config);
    if (!resolved) {
      return apiError("AMAPI credentials are not configured", 400);
    }

    const commandRes = await issueAmapiDeviceCommand(
      resolved.creds,
      device.amapiDeviceName,
      parsed.data.type
    );

    await logEvent({
      userId: auth.user.id,
      module: "SETTINGS",
      severity: "NOTICE",
      action: `Issued Remote ${parsed.data.type} to ${device.name}`,
      payload: {
        deviceId: device.id,
        amapiDeviceName: device.amapiDeviceName,
        commandType: parsed.data.type,
      },
      ip: req.headers.get("x-forwarded-for") || req.headers.get("x-real-ip") || null,
      userAgent: req.headers.get("user-agent") || null,
    }).catch(() => {});

    return apiSuccess({
      command: commandRes,
      message: `${parsed.data.type} command queued for ${device.name}`,
    });
  } catch (err: any) {
    return apiError(err?.message || "Failed to send remote command", 500);
  }
}
