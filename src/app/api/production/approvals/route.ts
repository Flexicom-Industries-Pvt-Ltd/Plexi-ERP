import { NextRequest } from "next/server";
import { z } from "zod";
import { requireApiAuth, isSuperAdminRole } from "@/lib/api-auth";
import { apiError, apiSuccess } from "@/lib/api-response";
import { PermissionRecord } from "@/lib/rbac-modules";
import {
  ApprovalSheetStatusFilter,
  ApprovalSheetType,
  ProductionApprovalsService,
} from "@/services/production-approvals.service";

export const dynamic = "force-dynamic";

const SHEET_TYPES: [ApprovalSheetType, ...ApprovalSheetType[]] = [
  "tape-plant-plan",
  "tape-plant-temperature",
  "tape-plant-drive",
  "tape-plant-raw",
  "tape-plant-post",
  "loom-reading",
  "loom-roll-cutting",
  "lamination-daily",
  "lamination-raw",
  "lamination-patch-raw",
  "lamination-wastage",
  "printing-daily",
  "printing-raw",
  "printing-wastage",
  "convertex-daily",
  "convertex-wastage",
  "valvomatic-daily",
  "valvomatic-wastage",
  "rp-wastage",
  "rp-production",
];

const ReviewSchema = z.object({
  sheetType: z.enum(SHEET_TYPES),
  id: z.string().min(1),
  decision: z.enum(["APPROVE", "RETURN_TO_DRAFT"]),
  remarks: z.string().max(500).optional(),
});

function buildApprovalContext(user: any) {
  const roleName = user.role || (user as { roleName?: string }).roleName;
  return {
    userId: user.id as string | undefined,
    userName: (user.name as string | null | undefined) ?? null,
    userEmail: (user.email as string | null | undefined) ?? null,
    roleName: (roleName as string | null | undefined) ?? null,
    isSuperAdmin: isSuperAdminRole(roleName),
    permissions: ((user.permissions as PermissionRecord[]) || []) as PermissionRecord[],
  };
}

export async function GET(request: NextRequest) {
  const authResult = await requireApiAuth();
  if (!authResult.ok) return authResult.response;

  const ctx = buildApprovalContext(authResult.user);
  const { searchParams } = new URL(request.url);
  const rawStatus = searchParams.get("status");
  const status: ApprovalSheetStatusFilter =
    rawStatus === "APPROVED" || rawStatus === "DRAFT" || rawStatus === "ALL"
      ? rawStatus
      : "SUBMITTED";
  const section = searchParams.get("section");
  const sheetType = searchParams.get("sheetType");
  const date = searchParams.get("date");
  const dateFrom = searchParams.get("dateFrom");
  const dateTo = searchParams.get("dateTo");
  const rawLimit = Number(searchParams.get("limit"));
  const limitPerType = Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : undefined;

  try {
    const data = await ProductionApprovalsService.listQueue(ctx, {
      status,
      section,
      sheetType,
      date,
      dateFrom,
      dateTo,
      limitPerType,
    });

    if (data.accessibleSections.length === 0) {
      return apiError("Forbidden: No readable production modules", 403);
    }

    return apiSuccess(data);
  } catch (err: any) {
    console.error("[ProductionApprovals API GET] Error:", err);
    return apiError(err?.message || "Failed to load approval queue", 500);
  }
}

export async function PATCH(request: NextRequest) {
  const authResult = await requireApiAuth();
  if (!authResult.ok) return authResult.response;

  try {
    const body = await request.json().catch(() => ({}));
    const parsed = ReviewSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(
        parsed.error.issues[0]?.message || "Invalid approval request",
        400
      );
    }

    const ip =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      request.headers.get("x-real-ip") ||
      null;

    const result = await ProductionApprovalsService.reviewSheet(
      buildApprovalContext(authResult.user),
      {
        ...parsed.data,
        ip,
        userAgent: request.headers.get("user-agent"),
      }
    );

    return apiSuccess(result);
  } catch (err: any) {
    const status = typeof err?.statusCode === "number" ? err.statusCode : 500;
    if (status >= 500) {
      console.error("[ProductionApprovals API PATCH] Error:", err);
    }
    return apiError(err?.message || "Failed to update approval status", status);
  }
}
