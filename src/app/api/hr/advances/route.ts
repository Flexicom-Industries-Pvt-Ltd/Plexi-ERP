import { NextRequest } from "next/server";
import { randomUUID } from "crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireApiAuth } from "@/lib/api-auth";
import {
  HrAdvanceStatus,
  HrEmployeeStatus,
  HrPaymentMode,
  Module,
} from "@/generated/prisma";
import { apiError, apiSuccess } from "@/lib/api-response";
import { getIstDateKey, getIstDayBounds } from "@/lib/hr/ist-time";
import {
  computeAdvanceEligibility,
  computePresentDayCredit,
  getIstMonthKey,
} from "@/lib/hr/payroll-engine";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth({
    module: [Module.HR, Module.SETTINGS, Module.DATA_CENTRE],
    action: "canRead",
  });
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const month = searchParams.get("month")?.trim() || getIstMonthKey();
  const cutoffDateStr = searchParams.get("cutoffDate")?.trim() || getIstDateKey();
  const status = searchParams.get("status")?.trim();
  const category = searchParams.get("category")?.trim();
  const search = searchParams.get("search")?.trim().toLowerCase() || "";

  const monthMatch = month.match(/^(\d{4})-(\d{2})$/);
  if (!monthMatch) return apiError("Invalid month (YYYY-MM)", 400);

  const monthStart = new Date(Date.UTC(Number(monthMatch[1]), Number(monthMatch[2]) - 1, 1));
  const { dbDate: cutoffDbDate } = getIstDayBounds(cutoffDateStr);

  try {
    const [requests, employees, attendances] = await Promise.all([
      db.hrAdvanceRequest.findMany({
        where: { month },
        orderBy: [{ requestDate: "desc" }, { createdAt: "desc" }],
      }),
      db.hrEmployee.findMany({
        where: { status: { not: HrEmployeeStatus.LEFT } },
        orderBy: [{ category: "asc" }, { employeeCode: "asc" }],
      }),
      db.dailyAttendance.findMany({
        where: {
          date: { gte: monthStart, lte: cutoffDbDate },
        },
        select: {
          employeeCode: true,
          workHours: true,
          presentDayCredit: true,
        },
      }),
    ]);

    const daysByCode = new Map<string, number>();
    for (const a of attendances) {
      const code = a.employeeCode.trim();
      const credit =
        a.presentDayCredit > 0 ? a.presentDayCredit : computePresentDayCredit(a.workHours);
      daysByCode.set(code, (daysByCode.get(code) || 0) + credit);
    }

    const empMap = new Map(employees.map((e) => [e.employeeCode, e]));

    const filteredRequests = requests.filter((r) => {
      if (status && status !== "ALL" && r.status !== status) return false;
      if (category && category !== "ALL") {
        const emp = empMap.get(r.employeeCode);
        if (!emp || emp.category !== category) return false;
      }
      if (search) {
        const hay = `${r.entryNo} ${r.employeeCode} ${r.employeeName} ${r.department} ${r.reason || ""}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    const employeeEligibility = employees.map((emp) => {
      const attendanceDays = Number((daysByCode.get(emp.employeeCode) || 0).toFixed(2));
      const { payableTillCutoff, eligibleAmount } = computeAdvanceEligibility({
        payType: emp.payType,
        baseSalary: emp.baseSalary,
        attendanceDays,
      });
      return {
        employeeId: emp.id,
        employeeCode: emp.employeeCode,
        name: emp.name,
        designation: emp.designation,
        department: emp.department,
        category: emp.category,
        payType: emp.payType,
        baseSalary: emp.baseSalary,
        attendanceDays,
        payableTillCutoff,
        eligibleAmount,
        defaultPaymentMode: emp.defaultPaymentMode,
        bankName: emp.bankName,
        ifscCode: emp.ifscCode,
        bankAccountNo: emp.bankAccountNo,
      };
    });

    const activeReqs = requests.filter((r) => r.status !== HrAdvanceStatus.REJECTED);
    const kpis = {
      totalRequests: requests.length,
      pendingCount: requests.filter(
        (r) =>
          r.status !== HrAdvanceStatus.SANCTIONED &&
          r.status !== HrAdvanceStatus.PAID &&
          r.status !== HrAdvanceStatus.REJECTED
      ).length,
      totalRequested: activeReqs.reduce((s, r) => s + r.amountRequested, 0),
      totalApproved: activeReqs.reduce((s, r) => s + r.amountApproved, 0),
      bankApproved: activeReqs
        .filter((r) => r.paymentMode === HrPaymentMode.BANK)
        .reduce((s, r) => s + r.amountApproved, 0),
      cashApproved: activeReqs
        .filter((r) => r.paymentMode === HrPaymentMode.CASH)
        .reduce((s, r) => s + r.amountApproved, 0),
    };

    return apiSuccess({
      month,
      cutoffDate: cutoffDateStr,
      requests: filteredRequests,
      eligibility: employeeEligibility,
      kpis,
    });
  } catch (err: any) {
    return apiError(err.message || "Failed to fetch advance requests", 500);
  }
}

const AdvanceCreateSchema = z.object({
  employeeCode: z.string().trim().min(1).max(64),
  requestDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  cutoffDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  againstType: z.enum(["ADVANCE", "BILL_NO"]).default("ADVANCE"),
  billNo: z.string().trim().max(64).optional().nullable(),
  reason: z.string().trim().max(500).optional().nullable(),
  attendanceDaysOverride: z.coerce.number().min(0).max(31).optional(),
  amountRequested: z.coerce.number().positive().max(1_000_000),
  amountApproved: z.coerce.number().min(0).max(1_000_000).optional(),
  paymentMode: z.nativeEnum(HrPaymentMode).optional(),
  deductMonth: z.string().regex(/^\d{4}-\d{2}$/).optional(),
});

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
    const parsed = AdvanceCreateSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(parsed.error.issues[0]?.message || "Invalid advance requisition", 400);
    }

    const d = parsed.data;
    const emp = await db.hrEmployee.findUnique({
      where: { employeeCode: d.employeeCode },
    });
    if (!emp) {
      return apiError(`Employee "${d.employeeCode}" not found in HR Employee Master`, 404);
    }

    const reqDateStr = d.requestDate || getIstDateKey();
    const cutoffDateStr = d.cutoffDate || reqDateStr;
    const month = cutoffDateStr.slice(0, 7);
    const deductMonth = d.deductMonth || month;
    const { dbDate: reqDbDate } = getIstDayBounds(reqDateStr);
    const { dbDate: cutoffDbDate } = getIstDayBounds(cutoffDateStr);

    const monthStart = new Date(
      Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1)
    );
    const attRows = await db.dailyAttendance.findMany({
      where: {
        employeeCode: emp.employeeCode,
        date: { gte: monthStart, lte: cutoffDbDate },
      },
      select: { workHours: true, presentDayCredit: true },
    });
    const computedDays = Number(
      attRows
        .reduce(
          (acc, a) =>
            acc + (a.presentDayCredit > 0 ? a.presentDayCredit : computePresentDayCredit(a.workHours)),
          0
        )
        .toFixed(2)
    );
    const attendanceDays = d.attendanceDaysOverride ?? computedDays;

    const { payableTillCutoff, eligibleAmount } = computeAdvanceEligibility({
      payType: emp.payType,
      baseSalary: emp.baseSalary,
      attendanceDays,
    });

    const compactMonth = month.replace("-", "");
    const existingCount = await db.hrAdvanceRequest.count({ where: { month } });
    let seq = existingCount + 1;
    let entryNo = `PR-${compactMonth}-${String(seq).padStart(3, "0")}`;
    while (await db.hrAdvanceRequest.findUnique({ where: { entryNo }, select: { id: true } })) {
      seq++;
      entryNo = `PR-${compactMonth}-${String(seq).padStart(3, "0")}`;
    }

    const created = await db.hrAdvanceRequest.create({
      data: {
        entryNo,
        month,
        requestDate: reqDbDate,
        cutoffDate: cutoffDbDate,
        employeeId: emp.id,
        employeeCode: emp.employeeCode,
        employeeName: emp.name,
        department: emp.department,
        designation: emp.designation,
        againstType: d.againstType,
        billNo: d.billNo || null,
        reason: d.reason || null,
        attendanceDays,
        payableTillCutoff,
        eligibleAmount,
        amountRequested: d.amountRequested,
        amountApproved: d.amountApproved ?? Math.min(d.amountRequested, eligibleAmount || d.amountRequested),
        paymentMode: d.paymentMode ?? emp.defaultPaymentMode,
        deductMonth,
        status: HrAdvanceStatus.PENDING,
        bankName: emp.bankName,
        ifscCode: emp.ifscCode,
        bankAccountNo: emp.bankAccountNo,
        createdById: auth.user?.id || null,
      },
    });

    await db.auditLog.create({
      data: {
        correlationId,
        userId: auth.user?.id || null,
        action: "CREATE_HR_ADVANCE_REQUEST",
        module: Module.HR,
        entityId: created.id,
        newValues: {
          entryNo: created.entryNo,
          employeeCode: created.employeeCode,
          amountRequested: created.amountRequested,
          eligibleAmount: created.eligibleAmount,
          paymentMode: created.paymentMode,
        },
        ipAddress: request.headers.get("x-forwarded-for") || "web-ui",
        userAgent: request.headers.get("user-agent") || "hr-advances",
        durationMs: Date.now() - startedAt,
      },
    });

    return apiSuccess({ request: created, message: `Created requisition ${created.entryNo}` }, { status: 201 });
  } catch (err: any) {
    return apiError(err.message || "Failed to create advance requisition", 500);
  }
}

const AdvanceStageUpdateSchema = z.object({
  id: z.string().min(1),
  status: z.nativeEnum(HrAdvanceStatus).optional(),
  amountApproved: z.coerce.number().min(0).max(1_000_000).optional(),
  paymentMode: z.nativeEnum(HrPaymentMode).optional(),
  deductMonth: z.string().regex(/^\d{4}-\d{2}$/).optional(),
  deptInchargeRemark: z.string().trim().max(300).optional().nullable(),
  hrRemark: z.string().trim().max(300).optional().nullable(),
  accountantRemark: z.string().trim().max(300).optional().nullable(),
  commercialRemark: z.string().trim().max(300).optional().nullable(),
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
    const parsed = AdvanceStageUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(parsed.error.issues[0]?.message || "Invalid requisition update", 400);
    }

    const d = parsed.data;
    const existing = await db.hrAdvanceRequest.findUnique({ where: { id: d.id } });
    if (!existing) return apiError("Advance requisition not found", 404);

    const actor = auth.user?.name || auth.user?.email || "HR Authority";
    const nextStatus = d.status ?? existing.status;

    const updated = await db.hrAdvanceRequest.update({
      where: { id: d.id },
      data: {
        status: nextStatus,
        ...(d.amountApproved !== undefined ? { amountApproved: d.amountApproved } : {}),
        ...(d.paymentMode !== undefined ? { paymentMode: d.paymentMode } : {}),
        ...(d.deductMonth !== undefined ? { deductMonth: d.deductMonth } : {}),
        ...(d.deptInchargeRemark !== undefined
          ? { deptInchargeRemark: d.deptInchargeRemark, deptInchargeBy: actor }
          : {}),
        ...(d.hrRemark !== undefined ? { hrRemark: d.hrRemark, hrBy: actor } : {}),
        ...(d.accountantRemark !== undefined
          ? { accountantRemark: d.accountantRemark, accountantBy: actor }
          : {}),
        ...(d.commercialRemark !== undefined ? { commercialRemark: d.commercialRemark } : {}),
        ...(nextStatus === HrAdvanceStatus.DEPT_RECOMMENDED && !existing.deptInchargeBy
          ? { deptInchargeBy: actor }
          : {}),
        ...(nextStatus === HrAdvanceStatus.HR_REVIEWED && !existing.hrBy ? { hrBy: actor } : {}),
        ...(nextStatus === HrAdvanceStatus.ACCOUNTS_VERIFIED && !existing.accountantBy
          ? { accountantBy: actor }
          : {}),
        ...(nextStatus === HrAdvanceStatus.SANCTIONED
          ? { sanctionBy: actor, sanctionedAt: new Date() }
          : {}),
        ...(nextStatus === HrAdvanceStatus.PAID
          ? {
              paidAt: new Date(),
              ...(existing.sanctionedAt ? {} : { sanctionBy: actor, sanctionedAt: new Date() }),
            }
          : {}),
      },
    });

    await db.auditLog.create({
      data: {
        correlationId,
        userId: auth.user?.id || null,
        action: "UPDATE_HR_ADVANCE_REQUISITION",
        module: Module.HR,
        entityId: updated.id,
        oldValues: { status: existing.status, amountApproved: existing.amountApproved },
        newValues: {
          status: updated.status,
          amountApproved: updated.amountApproved,
          paymentMode: updated.paymentMode,
        },
        ipAddress: request.headers.get("x-forwarded-for") || "web-ui",
        userAgent: request.headers.get("user-agent") || "hr-advances",
        durationMs: Date.now() - startedAt,
      },
    });

    return apiSuccess({ request: updated });
  } catch (err: any) {
    return apiError(err.message || "Failed to update advance requisition", 500);
  }
}
