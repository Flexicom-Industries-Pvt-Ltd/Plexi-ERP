import { NextRequest } from "next/server";
import { randomUUID } from "crypto";
import { db } from "@/lib/db";
import { apiSuccess, apiError } from "@/lib/api-response";
import { Module, PunchDirection, PunchSource } from "@/generated/prisma";
import { AttendanceProcessor } from "@/lib/hr/attendance-processor";
import { normalizePunchDirection, parseTimeWatchTimestamp } from "@/lib/hr/timewatch-client";
import { getIstDateKey, getIstTimeParts } from "@/lib/hr/ist-time";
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

    let insertedCount = 0;
    const affectedDates = new Set<string>();

    if (validPunches.length > 0) {
      let minMs = validPunches[0].punchTime.getTime();
      let maxMs = minMs;
      const codeSet = new Set<string>();
      for (const item of validPunches) {
        const ms = item.punchTime.getTime();
        if (ms < minMs) minMs = ms;
        if (ms > maxMs) maxMs = ms;
        codeSet.add(item.code);
        const istParts = getIstTimeParts(item.punchTime);
        affectedDates.add(istParts.dateKey);
        if (istParts.hours < 12) {
          affectedDates.add(getIstDateKey(new Date(item.punchTime.getTime() - 24 * 60 * 60 * 1000)));
        }
      }

      insertedCount = await db.$transaction(
        async (tx) => {
          const existing = await tx.attendancePunch.findMany({
            where: {
              employeeCode: { in: Array.from(codeSet) },
              punchTime: {
                gte: new Date(minMs - 45_000),
                lte: new Date(maxMs + 45_000),
              },
            },
            select: { employeeCode: true, punchTime: true },
          });

          const seenByCode = new Map<string, number[]>();
          for (const row of existing) {
            const list = seenByCode.get(row.employeeCode) ?? [];
            list.push(row.punchTime.getTime());
            seenByCode.set(row.employeeCode, list);
          }

          const toInsert: Array<{
            employeeCode: string;
            employeeName?: string;
            punchTime: Date;
            direction: PunchDirection;
            verifyMode: string;
            deviceId?: string;
            deviceName: string;
            source: PunchSource;
            rawPayload: any;
          }> = [];

          for (const item of validPunches) {
            const tMs = item.punchTime.getTime();
            const times = seenByCode.get(item.code) ?? [];
            if (times.some((prev) => Math.abs(prev - tMs) <= 45_000)) {
              continue;
            }
            times.push(tMs);
            seenByCode.set(item.code, times);

            toInsert.push({
              employeeCode: item.code,
              employeeName: item.employeeName,
              punchTime: item.punchTime,
              direction: item.direction,
              verifyMode: item.verifyMode,
              deviceId: item.deviceId,
              deviceName: item.deviceName,
              source: PunchSource.API_REALTIME,
              rawPayload: item.rawPayload,
            });
          }

          if (toInsert.length === 0) return 0;
          const created = await tx.attendancePunch.createMany({ data: toInsert });
          return created.count;
        },
        { timeout: 25_000 }
      );
    }

    // Process daily attendance aggregates for all affected IST dates
    for (const d of affectedDates) {
      await AttendanceProcessor.processDate(d);
    }

    if (insertedCount > 0 && typeof (db as any).auditLog?.create === "function") {
      try {
        await db.auditLog.create({
          data: {
            correlationId,
            action: "BIOMETRIC_PUNCH_INGEST",
            module: Module.HR,
            newValues: {
              received: punches.length,
              inserted: insertedCount,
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
      message: `Realtime punch ingested successfully. ${insertedCount} punches recorded.`,
      count: insertedCount,
      correlationId,
    });
  } catch (err: any) {
    return apiError(err.message || "Failed to process punch webhook", 500);
  }
}
