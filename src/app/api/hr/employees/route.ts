import { NextRequest } from "next/server";
import { randomUUID } from "crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireApiAuth } from "@/lib/api-auth";
import {
  HrCategory,
  HrEmployeeStatus,
  HrPayType,
  HrPaymentMode,
  Module,
} from "@/generated/prisma";
import { apiError, apiSuccess } from "@/lib/api-response";
import { inferHrCategory } from "@/lib/hr/payroll-engine";

export const dynamic = "force-dynamic";

function parseDateOrNull(raw?: string | null): Date | null {
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim();
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return Number.isNaN(dt.getTime()) ? null : dt;
}

const EmployeeCreateSchema = z.object({
  employeeCode: z.string().trim().min(1).max(32),
  name: z.string().trim().min(2).max(120),
  designation: z.string().trim().min(1).max(120),
  category: z.nativeEnum(HrCategory).optional(),
  department: z.string().trim().min(1).max(80).default("Floor Staff"),
  companyOrContractor: z.string().trim().max(80).default("Flexicom"),
  doj: z.string().optional().nullable(),
  rejoiningDate: z.string().optional().nullable(),
  leftDate: z.string().optional().nullable(),
  status: z.nativeEnum(HrEmployeeStatus).default(HrEmployeeStatus.ACTIVE),
  payType: z.nativeEnum(HrPayType).default(HrPayType.MONTHLY),
  baseSalary: z.coerce.number().min(0).max(5_000_000),
  shiftHours: z.coerce.number().min(4).max(24).default(12),
  epfNumber: z.string().trim().max(64).optional().nullable(),
  epfApplicable: z.boolean().default(false),
  esiNumber: z.string().trim().max(64).optional().nullable(),
  esiApplicable: z.boolean().default(false),
  defaultPaymentMode: z.nativeEnum(HrPaymentMode).default(HrPaymentMode.BANK),
  bankName: z.string().trim().max(120).optional().nullable(),
  bankBranch: z.string().trim().max(120).optional().nullable(),
  ifscCode: z.string().trim().max(32).optional().nullable(),
  bankAccountNo: z.string().trim().max(64).optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
});

const EmployeeUpdateSchema = EmployeeCreateSchema.partial().extend({
  id: z.string().min(1),
});

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth({
    module: [Module.HR, Module.SETTINGS, Module.DATA_CENTRE],
    action: "canRead",
  });
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const category = searchParams.get("category")?.trim();
  const status = searchParams.get("status")?.trim();
  const payType = searchParams.get("payType")?.trim();
  const search = searchParams.get("search")?.trim().toLowerCase();

  try {
    const allEmployees = await db.hrEmployee.findMany({
      orderBy: [{ status: "asc" }, { category: "asc" }, { employeeCode: "asc" }],
    });

    const filtered = allEmployees.filter((emp) => {
      if (category && category !== "ALL") {
        if (category === "LEFT_EMP") {
          if (emp.status !== HrEmployeeStatus.LEFT) return false;
        } else if (emp.category !== category) {
          return false;
        }
      }
      if (status && status !== "ALL" && emp.status !== status) {
        return false;
      }
      if (payType && payType !== "ALL" && emp.payType !== payType) {
        return false;
      }
      if (search) {
        const hay = `${emp.employeeCode} ${emp.name} ${emp.designation} ${emp.department} ${emp.bankAccountNo || ""}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    const stats = {
      total: allEmployees.length,
      active: allEmployees.filter((e) => e.status === HrEmployeeStatus.ACTIVE).length,
      onLeave: allEmployees.filter((e) => e.status === HrEmployeeStatus.ON_LEAVE).length,
      left: allEmployees.filter((e) => e.status === HrEmployeeStatus.LEFT).length,
      monthlyCount: allEmployees.filter((e) => e.payType === HrPayType.MONTHLY && e.status !== HrEmployeeStatus.LEFT).length,
      dailyCount: allEmployees.filter((e) => e.payType === HrPayType.DAILY && e.status !== HrEmployeeStatus.LEFT).length,
    };

    return apiSuccess({ employees: filtered, stats });
  } catch (err: any) {
    return apiError(err.message || "Failed to load HR employees", 500);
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
    const parsed = EmployeeCreateSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(parsed.error.issues[0]?.message || "Invalid employee payload", 400);
    }

    const d = parsed.data;
    const exists = await db.hrEmployee.findUnique({
      where: { employeeCode: d.employeeCode },
      select: { id: true },
    });
    if (exists) {
      return apiError(`Employee code "${d.employeeCode}" already exists`, 409);
    }

    const category = d.category ?? inferHrCategory(d.department, d.designation);
    const created = await db.hrEmployee.create({
      data: {
        employeeCode: d.employeeCode,
        name: d.name,
        designation: d.designation,
        category,
        department: d.department,
        companyOrContractor: d.companyOrContractor,
        doj: parseDateOrNull(d.doj),
        rejoiningDate: parseDateOrNull(d.rejoiningDate),
        leftDate: parseDateOrNull(d.leftDate),
        status: d.status,
        payType: d.payType,
        baseSalary: d.baseSalary,
        shiftHours: d.shiftHours,
        epfNumber: d.epfNumber || null,
        epfApplicable: d.epfApplicable,
        esiNumber: d.esiNumber || null,
        esiApplicable: d.esiApplicable,
        defaultPaymentMode: d.defaultPaymentMode,
        bankName: d.bankName || null,
        bankBranch: d.bankBranch || null,
        ifscCode: d.ifscCode?.toUpperCase() || null,
        bankAccountNo: d.bankAccountNo || null,
        notes: d.notes || null,
        isActive: d.status !== HrEmployeeStatus.LEFT,
      },
    });

    await db.auditLog.create({
      data: {
        correlationId,
        userId: auth.user?.id || null,
        action: "CREATE_HR_EMPLOYEE",
        module: Module.HR,
        entityId: created.id,
        newValues: {
          employeeCode: created.employeeCode,
          name: created.name,
          category: created.category,
          payType: created.payType,
          baseSalary: created.baseSalary,
        },
        ipAddress: request.headers.get("x-forwarded-for") || "web-ui",
        userAgent: request.headers.get("user-agent") || "hr-employees",
        durationMs: Date.now() - startedAt,
      },
    });

    return apiSuccess({ employee: created, message: `Added ${created.name} (${created.employeeCode})` }, { status: 201 });
  } catch (err: any) {
    return apiError(err.message || "Failed to create employee", 500);
  }
}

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
    const parsed = EmployeeUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(parsed.error.issues[0]?.message || "Invalid update payload", 400);
    }

    const { id, ...fields } = parsed.data;
    const existing = await db.hrEmployee.findUnique({ where: { id } });
    if (!existing) {
      return apiError("Employee not found", 404);
    }

    const nextStatus = fields.status ?? existing.status;
    const updated = await db.hrEmployee.update({
      where: { id },
      data: {
        ...(fields.employeeCode !== undefined ? { employeeCode: fields.employeeCode } : {}),
        ...(fields.name !== undefined ? { name: fields.name } : {}),
        ...(fields.designation !== undefined ? { designation: fields.designation } : {}),
        ...(fields.category !== undefined ? { category: fields.category } : {}),
        ...(fields.department !== undefined ? { department: fields.department } : {}),
        ...(fields.companyOrContractor !== undefined
          ? { companyOrContractor: fields.companyOrContractor }
          : {}),
        ...(fields.doj !== undefined ? { doj: parseDateOrNull(fields.doj) } : {}),
        ...(fields.rejoiningDate !== undefined
          ? { rejoiningDate: parseDateOrNull(fields.rejoiningDate) }
          : {}),
        ...(fields.leftDate !== undefined ? { leftDate: parseDateOrNull(fields.leftDate) } : {}),
        ...(fields.status !== undefined
          ? { status: fields.status, isActive: fields.status !== HrEmployeeStatus.LEFT }
          : {}),
        ...(fields.payType !== undefined ? { payType: fields.payType } : {}),
        ...(fields.baseSalary !== undefined ? { baseSalary: fields.baseSalary } : {}),
        ...(fields.shiftHours !== undefined ? { shiftHours: fields.shiftHours } : {}),
        ...(fields.epfNumber !== undefined ? { epfNumber: fields.epfNumber || null } : {}),
        ...(fields.epfApplicable !== undefined ? { epfApplicable: fields.epfApplicable } : {}),
        ...(fields.esiNumber !== undefined ? { esiNumber: fields.esiNumber || null } : {}),
        ...(fields.esiApplicable !== undefined ? { esiApplicable: fields.esiApplicable } : {}),
        ...(fields.defaultPaymentMode !== undefined
          ? { defaultPaymentMode: fields.defaultPaymentMode }
          : {}),
        ...(fields.bankName !== undefined ? { bankName: fields.bankName || null } : {}),
        ...(fields.bankBranch !== undefined ? { bankBranch: fields.bankBranch || null } : {}),
        ...(fields.ifscCode !== undefined
          ? { ifscCode: fields.ifscCode ? fields.ifscCode.toUpperCase() : null }
          : {}),
        ...(fields.bankAccountNo !== undefined
          ? { bankAccountNo: fields.bankAccountNo || null }
          : {}),
        ...(fields.notes !== undefined ? { notes: fields.notes || null } : {}),
        isActive: nextStatus !== HrEmployeeStatus.LEFT,
      },
    });

    await db.auditLog.create({
      data: {
        correlationId,
        userId: auth.user?.id || null,
        action: "UPDATE_HR_EMPLOYEE",
        module: Module.HR,
        entityId: updated.id,
        oldValues: {
          status: existing.status,
          baseSalary: existing.baseSalary,
          payType: existing.payType,
        },
        newValues: {
          status: updated.status,
          baseSalary: updated.baseSalary,
          payType: updated.payType,
        },
        ipAddress: request.headers.get("x-forwarded-for") || "web-ui",
        userAgent: request.headers.get("user-agent") || "hr-employees",
        durationMs: Date.now() - startedAt,
      },
    });

    return apiSuccess({ employee: updated, message: `Updated ${updated.name}` });
  } catch (err: any) {
    return apiError(err.message || "Failed to update employee", 500);
  }
}
