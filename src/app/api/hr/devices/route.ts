import { NextRequest } from "next/server";
import { randomUUID } from "crypto";
import { db } from "@/lib/db";
import { requireApiAuth } from "@/lib/api-auth";
import { Module } from "@/generated/prisma";
import { apiSuccess, apiError } from "@/lib/api-response";
import { parseTimeWatchTimestamp, timewatchClient } from "@/lib/hr/timewatch-client";
import { verifyBiometricWebhookRequest } from "@/lib/hr/webhook-auth";

export const dynamic = "force-dynamic";

function parseOptionalDate(raw: unknown): Date | null {
  if (!raw || typeof raw !== "string") return null;
  const parsed = parseTimeWatchTimestamp(raw);
  return isNaN(parsed.getTime()) ? null : parsed;
}

export async function GET(_request: NextRequest) {
  const auth = await requireApiAuth({
    module: [Module.HR, Module.SETTINGS, Module.DATA_CENTRE],
    action: "canRead",
  });
  if (!auth.ok) return auth.response;

  try {
    // 1. Live probe devices from TimeWatch
    const liveDevices = await timewatchClient.getDeviceList();

    // 2. Sync to local database
    if (liveDevices.success && liveDevices.devices.length > 0) {
      for (const dev of liveDevices.devices) {
        const lastConnected = parseOptionalDate(dev.LastConnected) ?? new Date();
        const lastLogAt = parseOptionalDate(dev.LastLog) ?? new Date();
        await db.biometricDevice.upsert({
          where: { serialNumber: dev.SerialNumber },
          update: {
            name: dev.DeviceName,
            ipAddress: dev.DeviceIP,
            status: dev.Status?.toUpperCase() === "ONLINE" ? "ONLINE" : "OFFLINE",
            userCount: dev.UserCount ?? 0,
            faceCount: dev.FaceCount ?? 0,
            fingerCount: dev.FingerCount ?? 0,
            lastConnected,
            lastLogAt,
          },
          create: {
            serialNumber: dev.SerialNumber,
            name: dev.DeviceName,
            ipAddress: dev.DeviceIP,
            status: dev.Status?.toUpperCase() === "ONLINE" ? "ONLINE" : "OFFLINE",
            userCount: dev.UserCount ?? 0,
            faceCount: dev.FaceCount ?? 0,
            fingerCount: dev.FingerCount ?? 0,
            lastConnected,
            lastLogAt,
          },
        });
      }
    }

    const devices = await db.biometricDevice.findMany({
      orderBy: { name: "asc" },
      include: {
        _count: { select: { punches: true } },
      },
    });

    return apiSuccess({ devices });
  } catch (err: any) {
    return apiError(err.message || "Failed to fetch devices", 500);
  }
}

/**
 * Accepts biometric device heartbeats/inventory updates pushed from the factory sync worker.
 */
export async function POST(request: NextRequest) {
  const hasWebhookHeader =
    request.headers.has("x-webhook-secret") ||
    request.headers.has("x-api-key") ||
    request.headers.has("authorization");

  if (hasWebhookHeader) {
    const webhookAuth = verifyBiometricWebhookRequest(request);
    if (!webhookAuth.ok) return webhookAuth.response;
  } else {
    const auth = await requireApiAuth({
      module: [Module.HR, Module.SETTINGS, Module.DATA_CENTRE],
      action: "canUpdate",
    });
    if (!auth.ok) return auth.response;
  }

  try {
    const body = await request.json().catch(() => null);
    if (!body) {
      return apiError("Invalid JSON payload", 400);
    }

    const items = Array.isArray(body) ? body : [body];
    if (items.length === 0) {
      return apiError("Empty device payload", 400);
    }
    if (items.length > 100) {
      return apiError("Payload too large: Maximum 100 devices per sync", 413);
    }

    let synced = 0;
    for (const dev of items) {
      if (!dev || typeof dev !== "object") continue;

      const serialNumber = String(
        dev.SerialNumber || dev.serialNumber || dev.MAC_ADDRESS || ""
      ).trim();
      if (!serialNumber) continue;

      const name = String(
        dev.DeviceName || dev.name || dev.LOCATION || serialNumber
      ).trim();
      const ipAddress =
        String(dev.DeviceIP || dev.ipAddress || dev.LEDIP || "").trim() || null;
      const location =
        String(dev.location || dev.LOCATION || dev.branch || "").trim() || null;
      const rawStatus = String(dev.Status ?? dev.status ?? "").trim().toUpperCase();
      const status = rawStatus === "ONLINE" || rawStatus === "1" || rawStatus === "TRUE"
        ? "ONLINE"
        : "OFFLINE";

      const userCount = Number.isFinite(Number(dev.UserCount ?? dev.userCount))
        ? Math.max(0, Math.trunc(Number(dev.UserCount ?? dev.userCount)))
        : 0;
      const faceCount = Number.isFinite(Number(dev.FaceCount ?? dev.faceCount))
        ? Math.max(0, Math.trunc(Number(dev.FaceCount ?? dev.faceCount)))
        : 0;
      const fingerCount = Number.isFinite(Number(dev.FingerCount ?? dev.fingerCount ?? dev.FPCount))
        ? Math.max(0, Math.trunc(Number(dev.FingerCount ?? dev.fingerCount ?? dev.FPCount)))
        : 0;

      const lastConnected = parseOptionalDate(dev.LastConnected ?? dev.lastConnected) ?? new Date();
      const lastLogAt = parseOptionalDate(dev.LastLog ?? dev.LastDownloaded ?? dev.lastLogAt);

      await db.biometricDevice.upsert({
        where: { serialNumber },
        update: {
          name,
          ipAddress,
          ...(location ? { location } : {}),
          status,
          userCount,
          faceCount,
          fingerCount,
          lastConnected,
          ...(lastLogAt ? { lastLogAt } : {}),
        },
        create: {
          serialNumber,
          name,
          ipAddress,
          location,
          status,
          userCount,
          faceCount,
          fingerCount,
          lastConnected,
          lastLogAt: lastLogAt ?? undefined,
        },
      });
      synced++;
    }

    return apiSuccess({ message: `Synced ${synced} biometric device(s).`, count: synced });
  } catch (err: any) {
    return apiError(err.message || "Failed to sync devices", 500);
  }
}

/**
 * Removes a stale or decommissioned biometric terminal record (punches remain preserved via SetNull).
 */
export async function DELETE(request: NextRequest) {
  const startedAt = Date.now();
  const correlationId = request.headers.get("x-correlation-id") || randomUUID();
  const auth = await requireApiAuth({
    module: [Module.HR, Module.SETTINGS, Module.DATA_CENTRE],
    action: "canDelete",
  });
  if (!auth.ok) return auth.response;

  const id = new URL(request.url).searchParams.get("id")?.trim();
  if (!id) {
    return apiError("Device id is required", 400);
  }

  try {
    const existing = await db.biometricDevice.findUnique({ where: { id } });
    if (!existing) {
      return apiError("Biometric device not found", 404);
    }

    await db.biometricDevice.delete({ where: { id } });
    await db.auditLog.create({
      data: {
        correlationId,
        userId: auth.user?.id || null,
        action: "DELETE_BIOMETRIC_DEVICE",
        module: Module.HR,
        entityId: id,
        oldValues: {
          serialNumber: existing.serialNumber,
          name: existing.name,
        },
        ipAddress: request.headers.get("x-forwarded-for") || "web-ui",
        userAgent: request.headers.get("user-agent") || "hr-devices",
        durationMs: Date.now() - startedAt,
      },
    });

    return apiSuccess({ message: `Removed device ${existing.name}.`, id });
  } catch (err: any) {
    return apiError(err.message || "Failed to delete biometric device", 500);
  }
}
