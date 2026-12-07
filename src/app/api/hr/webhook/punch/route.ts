import { NextRequest } from "next/server";
import { randomUUID } from "crypto";
import { db } from "@/lib/db";
import { apiSuccess, apiError } from "@/lib/api-response";
import { Module, PunchDirection, PunchSource } from "@/generated/prisma";
import { AttendanceProcessor } from "@/lib/hr/attendance-processor";
import { normalizePunchDirection, parseTimeWatchTimestamp } from "@/lib/hr/timewatch-client";
import { getIstDateKey } from "@/lib/hr/ist-time";
import { verifyBiometricWebhookRequest } from "@/lib/hr/webhook-auth";

export const dynamic = "force-dynamic";

interface NormalizedInboundPunch {
  code: string;
  employeeName?: string;
  punchTime: Date;
  direction: PunchDirection;
  verifyMode: string;
  deviceId?: string;
  deviceName: string;
  rawPayload: any;
}

/**
 * Inbound Real-Time Webhook for Biometric Punch Push
 * Called when workers punch on TimeWatch biometric devices (TWAPI or iAS local sync bridge).
 */
export async function POST(request: NextRequest) {
  const startedAt = Date.now();
  const correlationId = request.headers.get("x-correlation-id") || randomUUID();

  try {
    // Webhook security verification - fail closed if secret is missing (ERP-021)
    const webhookAuth = verifyBiometricWebhookRequest(request);
    if (!webhookAuth.ok) {
      return webhookAuth.response;
    }

    const body = await request.json().catch(() => null);
    if (!body) {
      return apiError("Invalid JSON payload", 400);
    }

    // Support single punch object or array of punches
    const punches = Array.isArray(body) ? body : [body];
    if (punches.length === 0) {
      return apiError("Empty punch payload", 400);
    }
    if (punches.length > 500) {
      return apiError("Payload too large: Maximum 500 punches per webhook request", 413);
    }

    const now = Date.now();
    const maxFutureTime = now + 5 * 60 * 1000; // 5 minutes clock skew allowance
    const maxPastTime = now - 30 * 24 * 60 * 60 * 1000; // 30 days max past age

    // Cache device lookups within this request to avoid N+1 database queries
    const deviceCache = new Map<string, { id: string; name: string } | null>();
    const validPunches: NormalizedInboundPunch[] = [];

    for (const p of punches) {
      if (!p || typeof p !== "object") continue;

      const code = String(
        p.UserID || p.PAYCODE || p.employeeCode || p.userId || ""
      ).trim();
      const rawTime = p.PunchTime || p.OFFICEPUNCH || p.punchTime || p.dateTime;

      if (!code || !rawTime) continue;

      const punchTime = parseTimeWatchTimestamp(String(rawTime));
      const punchMs = punchTime.getTime();
      if (isNaN(punchMs) || punchMs > maxFutureTime || punchMs < maxPastTime) {
        continue;
      }

      const rawMode = p.InOutMode ?? p.INOUT ?? p.direction ?? "0";
      const normalizedDir = normalizePunchDirection(String(rawMode));
      const direction: PunchDirection =
        normalizedDir === "IN"
          ? PunchDirection.IN
          : normalizedDir === "OUT"
          ? PunchDirection.OUT
          : PunchDirection.AUTO;

      const deviceSerial = String(
        p.DeviceID || p.deviceSerial || p.deviceId || p.SerialNumber || ""
      ).trim();

      let device: { id: string; name: string } | null = null;
      if (deviceSerial) {
        if (!deviceCache.has(deviceSerial)) {
          const found = await db.biometricDevice.findUnique({
            where: { serialNumber: deviceSerial },
            select: { id: true, name: true },
          });
          deviceCache.set(deviceSerial, found ?? null);
        }
        device = deviceCache.get(deviceSerial) ?? null;
      }

      const deviceName = String(
        p.DeviceName || p.deviceName || device?.name || "IKOLAHA FACTORY"
      ).trim();
      const verifyMode = String(p.VerifyMode || p.verifyMode || "Face").trim();
      const employeeName = String(p.Name || p.EMPNAME || p.employeeName || p.name || "").trim() || undefined;

      validPunches.push({
        code,
        employeeName,
        punchTime,
        direction,
        verifyMode,
        deviceId: device?.id,
        deviceName,
        rawPayload: p,
      });
    }

    const insertedIds: string[] = [];
    const affectedDates = new Set<string>();

    if (validPunches.length > 0) {
      await db.$transaction(async (tx) => {
        for (const item of validPunches) {
          const windowStart = new Date(item.punchTime.getTime() - 45000);
          const windowEnd = new Date(item.punchTime.getTime() + 45000);

          const existing = await tx.attendancePunch.findFirst({
            where: {
              employeeCode: item.code,
              punchTime: { gte: windowStart, lte: windowEnd },
            },
          });

          if (!existing) {
            const created = await tx.attendancePunch.create({
              data: {
                employeeCode: item.code,
                employeeName: item.employeeName,
                punchTime: item.punchTime,
                direction: item.direction,
                verifyMode: item.verifyMode,
                deviceId: item.deviceId,
                deviceName: item.deviceName,
                source: PunchSource.API_REALTIME,
                rawPayload: item.rawPayload,
              },
            });
            if (created?.id) {
              insertedIds.push(created.id);
            }
          }

          affectedDates.add(getIstDateKey(item.punchTime));
        }
      });
    }

    // Process daily attendance aggregates for all affected IST dates
    for (const d of affectedDates) {
      await AttendanceProcessor.processDate(d);
    }

    if (insertedIds.length > 0 && typeof (db as any).auditLog?.create === "function") {
      try {
        await db.auditLog.create({
          data: {
            correlationId,
            action: "BIOMETRIC_PUNCH_INGEST",
            module: Module.HR,
            newValues: {
              received: punches.length,
              inserted: insertedIds.length,
              dates: Array.from(affectedDates),
            },
            ipAddress: request.headers.get("x-forwarded-for") || "local-bridge",
            userAgent: request.headers.get("user-agent") || "biometric-webhook",
            durationMs: Date.now() - startedAt,
          },
        });
      } catch {
        // Non-blocking audit trail write
      }
    }

    return apiSuccess({
      message: `Realtime punch ingested successfully. ${insertedIds.length} punches recorded.`,
      count: insertedIds.length,
      correlationId,
    });
  } catch (err: any) {
    return apiError(err.message || "Failed to process punch webhook", 500);
  }
}
