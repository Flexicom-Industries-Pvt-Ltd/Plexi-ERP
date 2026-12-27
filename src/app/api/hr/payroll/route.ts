import { NextRequest } from "next/server";
import { randomUUID } from "crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireApiAuth } from "@/lib/api-auth";
import {
  AttendanceStatus,
  HrAdvanceStatus,
  HrEmployeeStatus,
  HrOtApprovalStatus,
  HrPaymentMode,
  Module,
} from "@/generated/prisma";
import { apiError, apiSuccess } from "@/lib/api-response";
import {
  computeMonthlyPayroll,
  getIstMonthKey,
  isCountablePresentCode,
} from "@/lib/hr/payroll-engine";

export const dynamic = "force-dynamic";

function parseMonthBounds(month: string) {
  const match = month.match(/^(\d{4})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const m = Number(match[2]);
  if (m < 1 || m > 12) return null;
  const daysInMonth = new Date(Date.UTC(year, m, 0)).getUTCDate();
  return {
    startDb: new Date(Date.UTC(year, m - 1, 1)),
    endDb: new Date(Date.UTC(year, m - 1, daysInMonth)),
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
  const paymentMode = searchParams.get("paymentMode")?.trim() || "ALL";
  const search = searchParams.get("search")?.trim().toLowerCase() || "";

  try {
    const [records, employees] = await Promise.all([
      db.hrPayrollRecord.findMany({
        where: { month },
        orderBy: [{ category: "asc" }, { employeeCode: "asc" }],
      }),
      db.hrEmployee.findMany({
        select: {
          employeeCode: true,
          status: true,
          bankName: true,
          bankBranch: true,
          ifscCode: true,
          bankAccountNo: true,
          epfApplicable: true,
          esiApplicable: true,
        },
      }),
    ]);

    const empMap = new Map(employees.map((e) => [e.employeeCode, e]));

    const enriched = records.map((r) => {
      const emp = empMap.get(r.employeeCode);
      return {
        ...r,
        employeeStatus: emp?.status || HrEmployeeStatus.ACTIVE,
        bankName: emp?.bankName || null,
        ifscCode: emp?.ifscCode || null,
        bankAccountNo: emp?.bankAccountNo || null,
      };
    });

    const filtered = enriched.filter((r) => {
      if (category === "LEFT_EMP") {
        if (r.employeeStatus !== HrEmployeeStatus.LEFT) return false;
      } else if (category !== "ALL" && r.category !== category) {
        return false;
      }
      if (paymentMode !== "ALL" && r.paymentMode !== paymentMode) return false;
      if (search) {
        const hay = `${r.employeeCode} ${r.employeeName} ${r.designation || ""} ${r.department}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    const kpis = {
      headcount: filtered.length,
      totalGrossPayable: filtered.reduce((s, r) => s + r.grossPayable, 0),
      totalOtSalary: filtered.reduce((s, r) => s + r.otSalary, 0),
      totalDeductions: filtered.reduce(
        (s, r) =>
          s +
          r.pfEmployee +
          r.esiEmployee +
          r.advanceDeduction +
          r.messDeduction +
          r.messDeductionBr +
          r.otherDeduction,
        0
      ),
      totalNetPayable: filtered.reduce((s, r) => s + r.netPayable, 0),
      bankNet: filtered
        .filter((r) => r.paymentMode === HrPaymentMode.BANK)
        .reduce((s, r) => s + r.netPayable, 0),
      cashNet: filtered
        .filter((r) => r.paymentMode === HrPaymentMode.CASH)
        .reduce((s, r) => s + r.netPayable, 0),
      totalPaid: filtered.reduce((s, r) => s + r.amountPaid, 0),
    };

    return apiSuccess({ month, records: filtered, kpis });
  } catch (err: any) {
    return apiError(err.message || "Failed to load payroll sheet", 500);
  }
}

export async function POST(request: NextRequest) {
  const startedAt = Date.now();
  const correlationId = request.headers.get("x-correlation-id") || randomUUID();
  const auth = await requireApiAuth({
    module: [Module.HR, Module.SETTINGS, Module.DATA_CENTRE],
    action: "canCreate",
  });
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json().catch(() => null);
    const month =
      typeof body?.month === "string" && /^\d{4}-\d{2}$/.test(body.month)
        ? body.month
        : getIstMonthKey();

    const bounds = parseMonthBounds(month);
    if (!bounds) return apiError("Invalid month format", 400);

    const [employees, attendances, overtimeEntries, advances, existingPayroll] = await Promise.all([
      db.hrEmployee.findMany({ orderBy: { employeeCode: "asc" } }),
      db.dailyAttendance.findMany({
        where: { date: { gte: bounds.startDb, lte: bounds.endDb } },
      }),
      db.hrOvertimeEntry.findMany({
        where: {
          month,
          approvalStatus: { not: HrOtApprovalStatus.NOT_CONFIRMED },
        },
      }),
      db.hrAdvanceRequest.findMany({
        where: {
          deductMonth: month,
          status: { in: [HrAdvanceStatus.SANCTIONED, HrAdvanceStatus.PAID] },
        },
      }),
      db.hrPayrollRecord.findMany({ where: { month } }),
    ]);

    const attHoursByEmp = new Map<string, { hours: number; markedDays: number }>();
    for (const a of attendances) {
      const code = a.employeeCode.trim();
      const cur = attHoursByEmp.get(code) || { hours: 0, markedDays: 0 };
      cur.hours += a.workHours;
      const attCode =
        a.attendanceCode ||
        (a.status === AttendanceStatus.ABSENT
          ? "ABNOR"
          : a.shiftName?.toUpperCase().includes("NIGHT")
          ? "B"
          : "A");
      if (isCountablePresentCode(attCode)) cur.markedDays += 1;
      attHoursByEmp.set(code, cur);
    }

    const otByEmp = new Map<string, number>();
    for (const o of overtimeEntries) {
      const code = o.employeeCode.trim();
      otByEmp.set(code, (otByEmp.get(code) || 0) + o.totalOtHours);
    }

    const advByEmp = new Map<string, number>();
    for (const adv of advances) {
      const code = adv.employeeCode.trim();
      advByEmp.set(code, (advByEmp.get(code) || 0) + adv.amountApproved);
    }

    const existingMap = new Map(existingPayroll.map((p) => [p.employeeCode, p]));
    let synced = 0;

    for (const emp of employees) {
      const att = attHoursByEmp.get(emp.employeeCode) || { hours: 0, markedDays: 0 };
      const otHours = Number((otByEmp.get(emp.employeeCode) || 0).toFixed(2));
      const advanceDeduction = Math.round(advByEmp.get(emp.employeeCode) || 0);
      const prev = existingMap.get(emp.employeeCode);

      if (prev?.isLocked) continue;
      if (emp.status === HrEmployeeStatus.LEFT && att.hours === 0 && otHours === 0 && !prev) {
        continue;
      }

      const calc = computeMonthlyPayroll({
        payType: emp.payType,
        baseSalary: emp.baseSalary,
        totalWorkHours: att.hours,
        markedDaysCount: att.markedDays,
        otHours,
        holidayPay: prev?.holidayPay ?? 0,
        attendanceIncentive: prev?.attendanceIncentive ?? 0,
        prodAllowance: prev?.prodAllowance ?? 0,
        extraIncentive: prev?.extraIncentive ?? 0,
        arrear: prev?.arrear ?? 0,
        epfApplicable: emp.epfApplicable,
        esiApplicable: emp.esiApplicable,
        advanceDeduction,
        messDeduction: prev?.messDeduction ?? 0,
        messDeductionBr: prev?.messDeductionBr ?? 0,
        otherDeduction: prev?.otherDeduction ?? 0,
        amountPaid: prev?.amountPaid ?? 0,
      });

      await db.hrPayrollRecord.upsert({
        where: { month_employeeCode: { month, employeeCode: emp.employeeCode } },
        update: {
          employeeId: emp.id,
          employeeName: emp.name,
          designation: emp.designation,
          department: emp.department,
          category: emp.category,
          payType: emp.payType,
          baseSalary: emp.baseSalary,
          shiftHours: emp.shiftHours,
          totalWorkHours: Number(att.hours.toFixed(2)),
          presentDays: calc.presentDays,
          markedDaysCount: calc.markedDaysCount,
          checkDiff: calc.checkDiff,
          pDayRate: calc.pDayRate,
          pHrsRate: calc.pHrsRate,
          otHours,
          otSalary: calc.otSalary,
          grossPayable: calc.grossPayable,
          pfEmployee: calc.pfEmployee,
          esiEmployee: calc.esiEmployee,
          pfEmployer: calc.pfEmployer,
          esiEmployer: calc.esiEmployer,
          advanceDeduction,
          netPayable: calc.netPayable,
          paymentDiff: calc.paymentDiff,
          paymentMode: prev?.paymentMode ?? emp.defaultPaymentMode,
        },
        create: {
          month,
          employeeId: emp.id,
          employeeCode: emp.employeeCode,
          employeeName: emp.name,
          designation: emp.designation,
          department: emp.department,
          category: emp.category,
          payType: emp.payType,
          baseSalary: emp.baseSalary,
          shiftHours: emp.shiftHours,
          totalWorkHours: Number(att.hours.toFixed(2)),
          presentDays: calc.presentDays,
          markedDaysCount: calc.markedDaysCount,
          checkDiff: calc.checkDiff,
          pDayRate: calc.pDayRate,
          pHrsRate: calc.pHrsRate,
          otHours,
          otSalary: calc.otSalary,
          grossPayable: calc.grossPayable,
          pfEmployee: calc.pfEmployee,
          esiEmployee: calc.esiEmployee,
          pfEmployer: calc.pfEmployer,
          esiEmployer: calc.esiEmployer,
          advanceDeduction,
          netPayable: calc.netPayable,
          paymentDiff: calc.paymentDiff,
          paymentMode: emp.defaultPaymentMode,
        },
      });
      synced++;
    }

    await db.auditLog.create({
      data: {
        correlationId,
        userId: auth.user?.id || null,
        action: "COMPUTE_HR_PAYROLL",
        module: Module.HR,
        newValues: { month, synced },
        ipAddress: request.headers.get("x-forwarded-for") || "web-ui",
        userAgent: request.headers.get("user-agent") || "hr-payroll",
        durationMs: Date.now() - startedAt,
      },
    });

    return apiSuccess({ month, synced, message: `Synced & computed payroll for ${synced} employees (${month}).` });
  } catch (err: any) {
    return apiError(err.message || "Failed to compute monthly payroll", 500);
  }
}

const PayrollRowPatchSchema = z.object({
  id: z.string().min(1),
  holidayPay: z.coerce.number().optional(),
  attendanceIncentive: z.coerce.number().optional(),
  prodAllowance: z.coerce.number().optional(),
  extraIncentive: z.coerce.number().optional(),
  arrear: z.coerce.number().optional(),
  pfEmployee: z.coerce.number().optional(),
  esiEmployee: z.coerce.number().optional(),
  advanceDeduction: z.coerce.number().optional(),
  messDeduction: z.coerce.number().optional(),
  messDeductionBr: z.coerce.number().optional(),
  otherDeduction: z.coerce.number().optional(),
  paymentMode: z.nativeEnum(HrPaymentMode).optional(),
  paymentStatus: z.enum(["PENDING", "BOOKED", "PAID"]).optional(),
  amountPaid: z.coerce.number().optional(),
  remarks: z.string().trim().max(300).optional().nullable(),
  isLocked: z.boolean().optional(),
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
    const parsed = PayrollRowPatchSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(parsed.error.issues[0]?.message || "Invalid payroll update", 400);
    }

    const d = parsed.data;
    const existing = await db.hrPayrollRecord.findUnique({ where: { id: d.id } });
    if (!existing) return apiError("Payroll row not found", 404);
    if (existing.isLocked && d.isLocked !== false) {
      return apiError("Payroll record is locked. Unlock it first to edit.", 423);
    }

    const emp = existing.employeeId
      ? await db.hrEmployee.findUnique({ where: { id: existing.employeeId } })
      : null;

    const holidayPay = d.holidayPay ?? existing.holidayPay;
    const attendanceIncentive = d.attendanceIncentive ?? existing.attendanceIncentive;
    const prodAllowance = d.prodAllowance ?? existing.prodAllowance;
    const extraIncentive = d.extraIncentive ?? existing.extraIncentive;
    const arrear = d.arrear ?? existing.arrear;
    const advanceDeduction = d.advanceDeduction ?? existing.advanceDeduction;
    const messDeduction = d.messDeduction ?? existing.messDeduction;
    const messDeductionBr = d.messDeductionBr ?? existing.messDeductionBr;
    const otherDeduction = d.otherDeduction ?? existing.otherDeduction;
    const amountPaid = d.amountPaid ?? existing.amountPaid;

    const calc = computeMonthlyPayroll({
      payType: existing.payType,
      baseSalary: existing.baseSalary,
      totalWorkHours: existing.totalWorkHours,
      markedDaysCount: existing.markedDaysCount,
      otHours: existing.otHours,
      holidayPay,
      attendanceIncentive,
      prodAllowance,
      extraIncentive,
      arrear,
      epfApplicable: emp?.epfApplicable ?? false,
      esiApplicable: emp?.esiApplicable ?? false,
      pfOverride: d.pfEmployee !== undefined ? d.pfEmployee : undefined,
      esiOverride: d.esiEmployee !== undefined ? d.esiEmployee : undefined,
      advanceDeduction,
      messDeduction,
      messDeductionBr,
      otherDeduction,
      amountPaid,
    });

    const actor = auth.user?.name || auth.user?.email || "HR Payroll";
    const updated = await db.hrPayrollRecord.update({
      where: { id: d.id },
      data: {
        holidayPay,
        attendanceIncentive,
        prodAllowance,
        extraIncentive,
        arrear,
        grossPayable: calc.grossPayable,
        pfEmployee: calc.pfEmployee,
        esiEmployee: calc.esiEmployee,
        pfEmployer: calc.pfEmployer,
        esiEmployer: calc.esiEmployer,
        advanceDeduction,
        messDeduction,
        messDeductionBr,
        otherDeduction,
        netPayable: calc.netPayable,
        paymentMode: d.paymentMode ?? existing.paymentMode,
        paymentStatus: d.paymentStatus ?? existing.paymentStatus,
        amountPaid,
        paymentDiff: calc.paymentDiff,
        ...(d.remarks !== undefined ? { remarks: d.remarks } : {}),
        ...(d.isLocked !== undefined
          ? {
              isLocked: d.isLocked,
              finalizedBy: d.isLocked ? actor : null,
              finalizedAt: d.isLocked ? new Date() : null,
            }
          : {}),
      },
    });

    await db.auditLog.create({
      data: {
        correlationId,
        userId: auth.user?.id || null,
        action: "UPDATE_HR_PAYROLL_ROW",
        module: Module.HR,
        entityId: updated.id,
        oldValues: { netPayable: existing.netPayable, paymentStatus: existing.paymentStatus },
        newValues: { netPayable: updated.netPayable, paymentStatus: updated.paymentStatus },
        ipAddress: request.headers.get("x-forwarded-for") || "web-ui",
        userAgent: request.headers.get("user-agent") || "hr-payroll",
        durationMs: Date.now() - startedAt,
      },
    });

    return apiSuccess({ record: updated });
  } catch (err: any) {
    return apiError(err.message || "Failed to update payroll row", 500);
  }
}
