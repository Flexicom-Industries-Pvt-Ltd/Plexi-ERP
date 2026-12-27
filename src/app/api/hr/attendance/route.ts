import { NextRequest } from "next/server";
import { randomUUID } from "crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireApiAuth } from "@/lib/api-auth";
import { AttendanceStatus, Module } from "@/generated/prisma";
import { apiSuccess, apiError } from "@/lib/api-response";
import { AttendanceProcessor } from "@/lib/hr/attendance-processor";
import { timewatchClient } from "@/lib/hr/timewatch-client";
import { getIstDateKey, getIstDayBounds, makeIstDate } from "@/lib/hr/ist-time";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth({
    module: [Module.HR, Module.SETTINGS, Module.DATA_CENTRE],
    action: "canRead",
  });
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const dateStr = searchParams.get("date") || getIstDateKey();
  const department = searchParams.get("department")?.trim();
  const shift = searchParams.get("shift")?.trim();
  const search = searchParams.get("search")?.trim().toLowerCase();

  try {
    const { dbDate, dateKey } = getIstDayBounds(dateStr);

    // Check if daily records exist for this date
    const recordsCount = await db.dailyAttendance.count({
      where: { date: dbDate },
    });

    // If zero records, auto-sync from TimeWatch client and process date
    if (recordsCount === 0) {
      const syncResult = await timewatchClient.getPunchData({
        fromDate: dateKey,
        toDate: dateKey,
      });

      if (syncResult.success && syncResult.data.length > 0) {
        for (const p of syncResult.data) {
          const duplicate = await db.attendancePunch.findFirst({
            where: {
              employeeCode: p.employeeCode,
              punchTime: p.punchTime,
            },
          });

          if (!duplicate) {
            await db.attendancePunch.create({
              data: {
                employeeCode: p.employeeCode,
                employeeName: p.employeeName,
                punchTime: p.punchTime,
                direction: p.direction,
                verifyMode: p.verifyMode,
                deviceName: p.deviceName,
                source: "API_REALTIME",
                rawPayload: p.rawPayload || undefined,
              },
            });
          }
        }
      }

      // Process day records against dynamic Shifts
      await AttendanceProcessor.processDate(dateKey);
    }

    // Build filter query
    const where: any = { date: dbDate };

    if (department && department !== "ALL") {
      where.department = { equals: department, mode: "insensitive" };
    }

    if (shift && shift !== "ALL") {
      where.shiftName = { equals: shift, mode: "insensitive" };
    }

    if (search) {
      where.OR = [
        { employeeName: { contains: search, mode: "insensitive" } },
        { employeeCode: { contains: search, mode: "insensitive" } },
      ];
    }

    const records = await db.dailyAttendance.findMany({
      where,
      orderBy: [{ status: "asc" }, { firstIn: "asc" }],
    });

    // Aggregate summary KPIs
    const allForDate = await db.dailyAttendance.findMany({
      where: { date: dbDate },
      select: { status: true, isLate: true, workHours: true },
    });

    const totalStaff = allForDate.length;
    const presentCount = allForDate.filter(
      (r) => r.status === "PRESENT" || r.status === "LATE" || r.status === "ON_DUTY"
    ).length;
    const lateCount = allForDate.filter((r) => r.isLate).length;
    const absentCount = allForDate.filter((r) => r.status === "ABSENT").length;
    const halfDayCount = allForDate.filter((r) => r.status === "HALF_DAY").length;

    // Fetch dynamic active shifts for filter dropdowns
    const activeShifts = await db.shift.findMany({
      where: { isActive: true },
      select: { id: true, name: true, startTime: true, endTime: true },
    });

    return apiSuccess({
      date: dateStr,
      kpis: {
        totalStaff,
        presentCount,
        lateCount,
        absentCount,
        halfDayCount,
        attendancePct: totalStaff > 0 ? Math.round((presentCount / totalStaff) * 100) : 0,
      },
      shifts: activeShifts,
      records,
    });
  } catch (err: any) {
    return apiError(err.message || "Failed to fetch attendance records", 500);
  }
}

const RegularizeSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  employeeCode: z.string().trim().min(1).max(64),
  employeeName: z.string().trim().max(120).optional(),
  department: z.string().trim().max(64).optional(),
  shiftName: z.string().trim().max(64).optional(),
  firstInTime: z.string().regex(/^\d{2}:\d{2}$/).optional().nullable(),
  lunchOutTime: z.string().regex(/^\d{2}:\d{2}$/).optional().nullable(),
  lunchInTime: z.string().regex(/^\d{2}:\d{2}$/).optional().nullable(),
  lastOutTime: z.string().regex(/^\d{2}:\d{2}$/).optional().nullable(),
  attendanceCode: z.string().trim().max(16).optional(),
  isPunchMissing: z.boolean().optional(),
  status: z.nativeEnum(AttendanceStatus),
  note: z.string().trim().min(2, "Reason / remark is required").max(500),
});

function parseIstHhMm(dateKey: string, hhmm?: string | null, baseDateShift = 0): Date | null {
  if (!hhmm) return null;
  const [y, m, d] = dateKey.split("-").map(Number);
  const [hh, mm] = hhmm.split(":").map(Number);
  const base = makeIstDate(y, m, d, hh, mm, 0);
  if (isNaN(base.getTime())) return null;
  return baseDateShift ? new Date(base.getTime() + baseDateShift * 86_400_000) : base;
}

/**
 * HR Manual Attendance Regularization (Missed Punch, ON_DUTY, WEEKLY_OFF, Shift Override).
 */
export async function PATCH(request: NextRequest) {
  const startedAt = Date.now();
  const correlationId = request.headers.get("x-correlation-id") || randomUUID();
  const auth = await requireApiAuth({
    module: [Module.HR, Module.SETTINGS, Module.DATA_CENTRE],
    action: "canUpdate",
  });
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json().catch(() => null);
    const parsed = RegularizeSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(parsed.error.issues[0]?.message || "Invalid regularization payload", 400);
    }

    const input = parsed.data;
    const { dbDate, dateKey } = getIstDayBounds(input.date);

    const existing = await db.dailyAttendance.findUnique({
      where: { date_employeeCode: { date: dbDate, employeeCode: input.employeeCode } },
    });

    const shiftName = input.shiftName || existing?.shiftName || "DAY";
    const shiftRow = await db.shift.findFirst({
      where: { name: { equals: shiftName, mode: "insensitive" } },
    });

    const firstIn =
      input.firstInTime !== undefined
        ? parseIstHhMm(dateKey, input.firstInTime)
        : existing?.firstIn ?? null;

    const lunchOut =
      input.lunchOutTime !== undefined
        ? parseIstHhMm(dateKey, input.lunchOutTime)
        : existing?.lunchOut ?? null;

    const lunchIn =
      input.lunchInTime !== undefined
        ? parseIstHhMm(dateKey, input.lunchInTime)
        : existing?.lunchIn ?? null;

    let lastOut =
      input.lastOutTime !== undefined
        ? parseIstHhMm(dateKey, input.lastOutTime)
        : existing?.lastOut ?? null;

    // Handle overnight exit time earlier than entry time (e.g. 20:00 -> 08:00 next morning)
    if (firstIn && lastOut && lastOut.getTime() < firstIn.getTime()) {
      lastOut = new Date(lastOut.getTime() + 86_400_000);
    }

    const fullDayHrs = shiftRow?.fullDayHours ?? 8.0;
    let workHours = existing?.workHours ?? 0;
    if (input.status === AttendanceStatus.ABSENT || input.status === AttendanceStatus.WEEKLY_OFF) {
      workHours = 0;
    } else if (firstIn && lastOut) {
      workHours = Math.max(
        0,
        parseFloat(((lastOut.getTime() - firstIn.getTime()) / (1000 * 60 * 60)).toFixed(2))
      );
    } else if (input.status === AttendanceStatus.ON_DUTY || input.status === AttendanceStatus.PRESENT) {
      workHours = fullDayHrs;
    } else if (input.status === AttendanceStatus.HALF_DAY) {
      workHours = shiftRow?.halfDayHours ?? 4.0;
    }

    const overtimeHours = Math.max(0, parseFloat((workHours - fullDayHrs).toFixed(2)));
    const presentDayCredit = Number((workHours / 12).toFixed(4));
    const isPunchMissing =
      input.isPunchMissing ??
      Boolean(input.attendanceCode && input.attendanceCode.toUpperCase().endsWith("-PM"));
    const attendanceCode =
      input.attendanceCode?.toUpperCase() ||
      (input.status === AttendanceStatus.ABSENT
        ? "ABNOR"
        : input.status === AttendanceStatus.ON_DUTY
        ? "OD"
        : shiftName.toUpperCase().includes("NIGHT") || shiftName === "B"
        ? isPunchMissing
          ? "B-PM"
          : "B"
        : isPunchMissing
        ? "A-PM"
        : "A");
    const actorName = auth.user?.name || auth.user?.email || "HR Manager";

    const updated = await db.dailyAttendance.upsert({
      where: { date_employeeCode: { date: dbDate, employeeCode: input.employeeCode } },
      update: {
        ...(input.employeeName ? { employeeName: input.employeeName } : {}),
        ...(input.department ? { department: input.department.toUpperCase() } : {}),
        shiftId: shiftRow?.id ?? existing?.shiftId ?? undefined,
        shiftName,
        firstIn,
        lunchOut,
        lunchIn,
        lastOut,
        workHours,
        overtimeHours,
        presentDayCredit,
        attendanceCode,
        isPunchMissing,
        status: input.status,
        isLate: input.status === AttendanceStatus.LATE,
        isRegularized: true,
        regularizedBy: actorName,
        regularizeNote: input.note,
      },
      create: {
        date: dbDate,
        employeeCode: input.employeeCode,
        employeeName: input.employeeName || `Staff ${input.employeeCode}`,
        department: (input.department || "GENERAL").toUpperCase(),
        shiftId: shiftRow?.id ?? undefined,
        shiftName,
        firstIn,
        lunchOut,
        lunchIn,
        lastOut,
        workHours,
        overtimeHours,
        presentDayCredit,
        attendanceCode,
        isPunchMissing,
        status: input.status,
        isLate: input.status === AttendanceStatus.LATE,
        isRegularized: true,
        regularizedBy: actorName,
        regularizeNote: input.note,
      },
    });

    await AttendanceProcessor.rebuildHeadcountForDate(dateKey);

    await db.auditLog.create({
      data: {
        correlationId,
        userId: auth.user?.id || null,
        action: "REGULARIZE_ATTENDANCE",
        module: Module.HR,
        entityId: updated.id,
        oldValues: existing
          ? {
              status: existing.status,
              firstIn: existing.firstIn,
              lastOut: existing.lastOut,
              workHours: existing.workHours,
            }
          : undefined,
        newValues: {
          employeeCode: input.employeeCode,
          date: dateKey,
          status: input.status,
          workHours,
          note: input.note,
        },
        ipAddress: request.headers.get("x-forwarded-for") || "web-ui",
        userAgent: request.headers.get("user-agent") || "hr-regularize",
        durationMs: Date.now() - startedAt,
      },
    });

    return apiSuccess({ message: "Attendance regularized successfully.", record: updated });
  } catch (err: any) {
    return apiError(err.message || "Failed to regularize attendance", 500);
  }
}

/**
 * Reprocesses punches for a selected IST date (and keeps manually regularized entries intact).
 */
export async function POST(request: NextRequest) {
  const auth = await requireApiAuth({
    module: [Module.HR, Module.SETTINGS, Module.DATA_CENTRE],
    action: "canUpdate",
  });
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json().catch(() => null);
    const dateStr = typeof body?.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date)
      ? body.date
      : getIstDateKey();

    await AttendanceProcessor.processDate(dateStr);
    return apiSuccess({ message: `Reprocessed punches & headcount for ${dateStr}.`, date: dateStr });
  } catch (err: any) {
    return apiError(err.message || "Failed to reprocess attendance", 500);
  }
}
