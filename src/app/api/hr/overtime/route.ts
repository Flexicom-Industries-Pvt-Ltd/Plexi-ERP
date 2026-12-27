import { NextRequest } from "next/server";
import { randomUUID } from "crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireApiAuth } from "@/lib/api-auth";
import { HrEmployeeStatus, HrOtApprovalStatus, Module } from "@/generated/prisma";
import { apiError, apiSuccess } from "@/lib/api-response";
import { getIstDayBounds } from "@/lib/hr/ist-time";
import { computeCompensationRates, getIstMonthKey } from "@/lib/hr/payroll-engine";

export const dynamic = "force-dynamic";

function parseMonthBounds(monthStr: string) {
  const match = monthStr.match(/^(\d{4})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    daysInMonth,
    startDb: new Date(Date.UTC(year, month - 1, 1)),
    endDb: new Date(Date.UTC(year, month - 1, daysInMonth)),
  };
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

  const bounds = parseMonthBounds(month);
  if (!bounds) return apiError("Invalid month (YYYY-MM)", 400);

  try {
    const [employees, entries] = await Promise.all([
      db.hrEmployee.findMany({
        orderBy: [{ category: "asc" }, { employeeCode: "asc" }],
      }),
      db.hrOvertimeEntry.findMany({
        where: { month },
        orderBy: { date: "asc" },
      }),
    ]);

    const otByEmpDay = new Map<string, Map<number, (typeof entries)[number]>>();
    for (const e of entries) {
      const code = e.employeeCode.trim();
      const day = e.date.getUTCDate();
      let map = otByEmpDay.get(code);
      if (!map) {
        map = new Map();
        otByEmpDay.set(code, map);
      }
      map.set(day, e);
    }

    const filtered = employees.filter((emp) => {
      if (emp.status === HrEmployeeStatus.LEFT) {
        const hasOt = otByEmpDay.has(emp.employeeCode);
        if (!hasOt) return false;
      }
      if (category !== "ALL" && emp.category !== category) return false;
      if (search) {
        const hay = `${emp.employeeCode} ${emp.name} ${emp.designation} ${emp.department}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    let grandTotalHours = 0;
    let grandTotalSalary = 0;

    const rows = filtered.map((emp) => {
      const empMap = otByEmpDay.get(emp.employeeCode) || new Map();
      const days: Record<
        number,
        {
          regularOtHours: number;
          doubleShiftHours: number;
          totalOtHours: number;
          isDayPlusNight: boolean;
          approvalStatus: HrOtApprovalStatus;
          remarks: string | null;
        }
      > = {};

      let totalHours = 0;
      let doubleShiftDays = 0;

      for (let d = 1; d <= bounds.daysInMonth; d++) {
        const entry = empMap.get(d);
        if (!entry) continue;
        days[d] = {
          regularOtHours: entry.regularOtHours,
          doubleShiftHours: entry.doubleShiftHours,
          totalOtHours: entry.totalOtHours,
          isDayPlusNight: entry.isDayPlusNight,
          approvalStatus: entry.approvalStatus,
          remarks: entry.remarks,
        };
        if (entry.approvalStatus !== HrOtApprovalStatus.NOT_CONFIRMED) {
          totalHours += entry.totalOtHours;
        }
        if (entry.isDayPlusNight) doubleShiftDays += 1;
      }

      const { pDayRate, pHrsRate } = computeCompensationRates(emp.payType, emp.baseSalary);
      const otSalary = Math.round(totalHours * pHrsRate);

      grandTotalHours += totalHours;
      grandTotalSalary += otSalary;

      return {
        employeeId: emp.id,
        employeeCode: emp.employeeCode,
        name: emp.name,
        designation: emp.designation,
        department: emp.department,
        category: emp.category,
        status: emp.status,
        doj: emp.doj ? emp.doj.toISOString().slice(0, 10) : null,
        payType: emp.payType,
        baseSalary: emp.baseSalary,
        pDayRate: Number(pDayRate.toFixed(2)),
        pHrsRate: Number(pHrsRate.toFixed(2)),
        totalHours: Number(totalHours.toFixed(2)),
        doubleShiftDays,
        otSalary,
        days,
      };
    });

    return apiSuccess({
      month,
      daysInMonth: bounds.daysInMonth,
      kpis: {
        employeesWithOt: rows.filter((r) => r.totalHours > 0).length,
        totalOtHours: Number(grandTotalHours.toFixed(2)),
        totalOtSalary: grandTotalSalary,
      },
      rows,
    });
  } catch (err: any) {
    return apiError(err.message || "Failed to load Overtime register", 500);
  }
}

const OvertimeUpsertSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  employeeCode: z.string().trim().min(1).max(64),
  regularOtHours: z.coerce.number().min(0).max(24).default(0),
  isDayPlusNight: z.boolean().default(false),
  doubleShiftHours: z.coerce.number().min(0).max(12).optional(),
  approvalStatus: z.nativeEnum(HrOtApprovalStatus).default(HrOtApprovalStatus.APPROVED),
  remarks: z.string().trim().max(300).optional().nullable(),
});

export async function PUT(request: NextRequest) {
  const startedAt = Date.now();
  const correlationId = request.headers.get("x-correlation-id") || randomUUID();
  const auth = await requireApiAuth({
    module: [Module.HR, Module.SETTINGS, Module.DATA_CENTRE],
    action: "canUpdate",
  });
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json().catch(() => null);
    const parsed = OvertimeUpsertSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(parsed.error.issues[0]?.message || "Invalid overtime payload", 400);
    }

    const d = parsed.data;
    const { dbDate, dateKey } = getIstDayBounds(d.date);
    const month = dateKey.slice(0, 7);
    const emp = await db.hrEmployee.findUnique({
      where: { employeeCode: d.employeeCode },
      select: { id: true },
    });

    const doubleShiftHours = d.isDayPlusNight ? d.doubleShiftHours ?? 12 : 0;
    const totalOtHours = Number((d.regularOtHours + doubleShiftHours).toFixed(2));
    const actor = auth.user?.name || auth.user?.email || "HR Supervisor";

    if (totalOtHours === 0 && !d.isDayPlusNight && d.approvalStatus !== HrOtApprovalStatus.NOT_CONFIRMED) {
      await db.hrOvertimeEntry.deleteMany({
        where: { date: dbDate, employeeCode: d.employeeCode },
      });
      return apiSuccess({ deleted: true, date: dateKey, employeeCode: d.employeeCode });
    }

    const saved = await db.hrOvertimeEntry.upsert({
      where: { date_employeeCode: { date: dbDate, employeeCode: d.employeeCode } },
      update: {
        month,
        employeeId: emp?.id ?? null,
        regularOtHours: d.regularOtHours,
        doubleShiftHours,
        totalOtHours,
        isDayPlusNight: d.isDayPlusNight,
        approvalStatus: d.approvalStatus,
        remarks: d.remarks || (d.isDayPlusNight ? "DAY+NIGHT" : null),
        updatedByName: actor,
      },
      create: {
        month,
        date: dbDate,
        employeeId: emp?.id ?? null,
        employeeCode: d.employeeCode,
        regularOtHours: d.regularOtHours,
        doubleShiftHours,
        totalOtHours,
        isDayPlusNight: d.isDayPlusNight,
        approvalStatus: d.approvalStatus,
        remarks: d.remarks || (d.isDayPlusNight ? "DAY+NIGHT" : null),
        updatedByName: actor,
      },
    });

    await db.auditLog.create({
      data: {
        correlationId,
        userId: auth.user?.id || null,
        action: "UPSERT_HR_OVERTIME",
        module: Module.HR,
        entityId: saved.id,
        newValues: {
          employeeCode: d.employeeCode,
          date: dateKey,
          regularOtHours: d.regularOtHours,
          doubleShiftHours,
          totalOtHours,
          isDayPlusNight: d.isDayPlusNight,
          approvalStatus: d.approvalStatus,
        },
        ipAddress: request.headers.get("x-forwarded-for") || "web-ui",
        userAgent: request.headers.get("user-agent") || "hr-overtime",
        durationMs: Date.now() - startedAt,
      },
    });

    return apiSuccess({ entry: saved });
  } catch (err: any) {
    return apiError(err.message || "Failed to save overtime entry", 500);
  }
}
