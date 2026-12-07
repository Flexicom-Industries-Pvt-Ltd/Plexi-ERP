import { NextRequest } from "next/server";
import { Module } from "@/generated/prisma";
import { requireApiAuth, isSuperAdminRole } from "@/lib/api-auth";
import { apiError, apiSuccess } from "@/lib/api-response";
import { DocumentControlService } from "@/services/document-control.service";
import { z } from "zod";

const RetractSchema = z.object({
  reason: z.string().trim().min(3, "Retraction reason must be at least 3 characters").max(500),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ docRef: string }> }
) {
  const authResult = await requireApiAuth();
  if (!authResult.ok) return authResult.response;

  const user = authResult.user as any;
  const roleName = user.role || user.roleName;
  if (!isSuperAdminRole(roleName)) {
    const permissions =
      (user.permissions as Array<{ module: string; canUpdate?: boolean; canDelete?: boolean }>) || [];
    const canRetract = permissions.some(
      (p) =>
        (p.module === Module.DOCUMENT_CONTROL || p.module === "ALL") &&
        Boolean(p.canUpdate || p.canDelete)
    );
    if (!canRetract) {
      return apiError("Forbidden: Insufficient permissions to retract documents", 403);
    }
  }

  try {
    const raw = await req.json();
    const parsed = RetractSchema.safeParse(raw);
    if (!parsed.success) {
      return apiError(
        parsed.error.issues[0]?.message || "Please provide a valid retraction reason",
        400
      );
    }

    const { docRef } = await context.params;
    const decodedRef = decodeURIComponent(docRef);

    const updated = await DocumentControlService.retractDocument({
      docRef: decodedRef,
      reason: parsed.data.reason,
      retractedById: user.id || null,
      retractedByName: user.name || user.email || "Authorized User",
    });

    return apiSuccess(updated);
  } catch (err: any) {
    const msg = err?.message || "Failed to retract document";
    const status = msg.includes("not found") ? 404 : msg.includes("already") ? 409 : 500;
    return apiError(msg, status);
  }
}
