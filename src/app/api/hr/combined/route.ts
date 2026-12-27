import { NextRequest } from "next/server";
import { randomUUID } from "crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireApiAuth } from "@/lib/api-auth";
import { AttendanceStatus, HrEmployeeStatus, Module } from "@/generated/prisma";
import { apiError, apiSuccess } from "@/lib/api-response";
import { getIstDayBounds, makeIstDate } from "@/lib/hr/ist-time";
import {
  computePresentDayCredit,
  getIstMonthKey,
  isCountablePresentCode,
} from "@/lib/hr/payroll-engine";
import { AttendanceProcessor } from "@/lib/hr/attendance-processor";

export const dynamic = "force-dynamic";

function parseMonthBounds(monthStr: string) {
  const match = monthStr.match(/^(\d{4})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const startDb = new Date(Date.UTC(year, month - 1, 1));
  const endDb = new Date(Date.UTC(year, month - 1, daysInMonth));
  return { year, month, daysInMonth, startDb, endDb };
}

function parseHhMmOnDate(dateKey: string, hhmm?: string | null): Date | null {
  if (!hhmm || !/^\d{2}:\d{2}$/.test(hhmm)) return null;
  const [y, m, d] = dateKey.split("-").map(Number);
  const [hh, mm] = hhmm.split(":").map(Number);
  const dt = makeIstDate(y, m, d, hh, mm, 0);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth({
    module: [Module.HR, Module.SETTINGS, Module.DATA_CENTRE],
    action: "canRead",
  });
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const month = searchParams.get("month")?.trim() || getIstMonthKey();
  const category = searchParams.get("category")?.trim() || "ALL";
  const search = searchParams.get("search")?.trim().toLowerCase() || "";
  const includeLeft = searchParams.get("includeLeft") === "true" || category === "LEFT_EMP";

  const bounds = parseMonthBounds(month);
  if (!bounds) return apiError("Invalid month format (expected YYYY-MM)", 400);

  try {
    const [employees, attendances] = await Promise.all([
      db.hrEmployee.findMany({
        orderBy: [{ category: "asc" }, { employeeCode: "asc" }],
      }),
      db.dailyAttendance.findMany({
        where: {
          date: { gte: bounds.startDb, lte: bounds.endDb },
        },
        orderBy: { date: "asc" },
      }),
    ]);

    const attByEmpDay = new Map<string, Map<number, (typeof attendances)[number]>>();
    for (const rec of attendances) {
      const code = rec.employeeCode.trim();
      const day = rec.date.getUTCDate();
      let map = attByEmpDay.get(code);
      if (!map) {
        map = new Map();
        attByEmpDay.set(code, map);
      }
      map.set(day, rec);
    }

    const filteredEmps = employees.filter((emp) => {
      if (category === "LEFT_EMP") {
        if (emp.status !== HrEmployeeStatus.LEFT) return false;
      } else {
        if (!includeLeft && emp.status === HrEmployeeStatus.LEFT) return false;
        if (category !== "ALL" && emp.category !== category) return false;
      }
      if (search) {
        const hay = `${emp.employeeCode} ${emp.name} ${emp.designation} ${emp.department}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    const rows = filteredEmps.map((emp) => {
      const empDays = attByEmpDay.get(emp.employeeCode) || new Map();
      const days: Record<
        number,
        {
          code: string;
          shiftName: string | null;
          workHours: number;
          overtimeHours: number;
          presentDayCredit: number;
          isPunchMissing: boolean;
          isRegularized: boolean;
          firstIn: string | null;
          lunchOut: string | null;
          lunchIn: string | null;
          lastOut: string | null;
        }
      > = {};

      let totalWorkHours = 0;
      let presentDays = 0;
      let markedDaysCount = 0;
      let totalOtHours = 0;

      for (let d = 1; d <= bounds.daysInMonth; d++) {
        const rec = empDays.get(d);
        if (!rec) continue;
        const derivedCode =
          rec.attendanceCode ||
          (rec.status === AttendanceStatus.ABSENT
            ? "ABNOR"
            : rec.status === AttendanceStatus.ON_DUTY
            ? "OD"
            : rec.shiftName?.toUpperCase().includes("NIGHT") || rec.shiftName === "B"
            ? "B"
            : "A");

        const credit =
          rec.presentDayCredit > 0
            ? rec.presentDayCredit
            : computePresentDayCredit(rec.workHours);

        totalWorkHours += rec.workHours;
        presentDays += credit;
        totalOtHours += rec.overtimeHours;
        if (isCountablePresentCode(derivedCode)) {
          markedDaysCount += 1;
        }

        days[d] = {
          code: derivedCode,
          shiftName: rec.shiftName,
          workHours: rec.workHours,
          overtimeHours: rec.overtimeHours,
          presentDayCredit: credit,
          isPunchMissing: rec.isPunchMissing,
          isRegularized: rec.isRegularized,
          firstIn: rec.firstIn ? rec.firstIn.toISOString() : null,
          lunchOut: rec.lunchOut ? rec.lunchOut.toISOString() : null,
          lunchIn: rec.lunchIn ? rec.lunchIn.toISOString() : null,
          lastOut: rec.lastOut ? rec.lastOut.toISOString() : null,
        };
      }

      const roundedPresentDays = Number(presentDays.toFixed(2));
      return {
        employeeId: emp.id,
        employeeCode: emp.employeeCode,
        name: emp.name,
        designation: emp.designation,
        department: emp.department,
        category: emp.category,
        status: emp.status,
        payType: emp.payType,
        baseSalary: emp.baseSalary,
        shiftHours: emp.shiftHours,
        totalWorkHours: Number(totalWorkHours.toFixed(2)),
        presentDays: roundedPresentDays,
        markedDaysCount,
        checkDiff: Number((markedDaysCount - roundedPresentDays).toFixed(2)),
        totalOtHours: Number(totalOtHours.toFixed(2)),
        days,
      };
    });

    return apiSuccess({
      month,
      daysInMonth: bounds.daysInMonth,
      rows,
    });
  } catch (err: any) {
    return apiError(err.message || "Failed to load monthly combined sheet", 500);
  }
}

const CombinedCellUpdateSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  employeeCode: z.string().trim().min(1).max(64),
  attendanceCode: z.enum(["A", "B", "PH", "OD", "ABIR", "ABNOR", "A-PM", "B-PM", "LEAVE", "LEFT"]),
  workHours: z.coerce.number().min(0).max(24).optional(),
  firstInTime: z.string().regex(/^\d{2}:\d{2}$/).optional().nullable(),
  lunchOutTime: z.string().regex(/^\d{2}:\d{2}$/).optional().nullable(),
  lunchInTime: z.string().regex(/^\d{2}:\d{2}$/).optional().nullable(),
  lastOutTime: z.string().regex(/^\d{2}:\d{2}$/).optional().nullable(),
  note: z.string().trim().max(300).optional(),
});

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
    const parsed = CombinedCellUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(parsed.error.issues[0]?.message || "Invalid marking cell payload", 400);
    }

    const input = parsed.data;
    const { dbDate, dateKey } = getIstDayBounds(input.date);

    const emp = await db.hrEmployee.findUnique({
      where: { employeeCode: input.employeeCode },
    });

    const code = input.attendanceCode;
    const isNight = code === "B" || code === "B-PM";
    const isPunchMissing = code === "A-PM" || code === "B-PM";
    const defaultShiftHrs = emp?.shiftHours ?? 12;

    let status: AttendanceStatus = AttendanceStatus.PRESENT;
    let firstIn = parseHhMmOnDate(dateKey, input.firstInTime);
    const lunchOut = parseHhMmOnDate(dateKey, input.lunchOutTime);
    const lunchIn = parseHhMmOnDate(dateKey, input.lunchInTime);
    let lastOut = parseHhMmOnDate(dateKey, input.lastOutTime);

    if (firstIn && lastOut && lastOut.getTime() < firstIn.getTime()) {
      lastOut = new Date(lastOut.getTime() + 86_400_000);
    }

    let workHours = input.workHours ?? 0;
    if (code === "ABIR" || code === "ABNOR" || code === "LEAVE" || code === "LEFT") {
      status = code === "LEAVE" ? AttendanceStatus.WEEKLY_OFF : AttendanceStatus.ABSENT;
      firstIn = null;
      lastOut = null;
      workHours = 0;
    } else if (code === "OD" || code === "PH") {
      status = AttendanceStatus.ON_DUTY;
      workHours = input.workHours ?? defaultShiftHrs;
    } else {
      status = AttendanceStatus.PRESENT;
      if (isPunchMissing && !firstIn && !lastOut) {
        firstIn = parseHhMmOnDate(dateKey, isNight ? "20:00" : "08:00");
        lastOut = parseHhMmOnDate(dateKey, isNight ? "08:00" : "20:00");
        if (isNight && firstIn && lastOut) {
          lastOut = new Date(lastOut.getTime() + 86_400_000);
        }
      }
      if (firstIn && lastOut && input.workHours === undefined) {
        workHours = Number(
          Math.max(0, (lastOut.getTime() - firstIn.getTime()) / 3_600_000).toFixed(2)
        );
      } else if (input.workHours === undefined) {
        workHours = defaultShiftHrs;
      }
    }

    const presentDayCredit = computePresentDayCredit(workHours);
    const shiftName = isNight ? "Night" : "Day";
    const actor = auth.user?.name || auth.user?.email || "HR Admin";

    const updated = await db.dailyAttendance.upsert({
      where: {
        date_employeeCode: { date: dbDate, employeeCode: input.employeeCode },
      },
      update: {
        employeeName: emp?.name || input.employeeCode,
        department: emp?.department || "Floor Staff",
        shiftName,
        firstIn,
        lunchOut,
        lunchIn,
        lastOut,
        workHours,
        presentDayCredit,
        attendanceCode: code,
        isPunchMissing,
        status,
        isRegularized: true,
        regularizedBy: actor,
        regularizeNote: input.note || `Marked ${code} in Combined Sheet`,
      },
      create: {
        date: dbDate,
        employeeCode: input.employeeCode,
        employeeName: emp?.name || input.employeeCode,
        department: emp?.department || "Floor Staff",
        shiftName,
        firstIn,
        lunchOut,
        lunchIn,
        lastOut,
        workHours,
        presentDayCredit,
        attendanceCode: code,
        isPunchMissing,
        status,
        isRegularized: true,
        regularizedBy: actor,
        regularizeNote: input.note || `Marked ${code} in Combined Sheet`,
      },
    });

    await AttendanceProcessor.rebuildHeadcountForDate(dateKey);

    await db.auditLog.create({
      data: {
        correlationId,
        userId: auth.user?.id || null,
        action: "UPDATE_COMBINED_ATTENDANCE_CELL",
        module: Module.HR,
        entityId: updated.id,
        newValues: {
          employeeCode: input.employeeCode,
          date: dateKey,
          attendanceCode: code,
          workHours,
          presentDayCredit,
          isPunchMissing,
        },
        ipAddress: request.headers.get("x-forwarded-for") || "web-ui",
        userAgent: request.headers.get("user-agent") || "hr-combined",
        durationMs: Date.now() - startedAt,
      },
    });

    return apiSuccess({ record: updated });
  } catch (err: any) {
    return apiError(err.message || "Failed to update attendance cell", 500);
  }
}
