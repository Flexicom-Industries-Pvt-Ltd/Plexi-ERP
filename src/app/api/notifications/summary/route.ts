import { NextRequest } from "next/server";
import { requireApiAuth, isSuperAdminRole } from "@/lib/api-auth";
import { apiError, apiSuccess } from "@/lib/api-response";
import { PermissionRecord } from "@/lib/rbac-modules";
import { NotificationsService } from "@/services/notifications.service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const authResult = await requireApiAuth();
  if (!authResult.ok) return authResult.response;

  const { user } = authResult;
  const { searchParams } = new URL(request.url);
  const forceRefresh = searchParams.get("refresh") === "1";

  const roleName = user.role || (user as { roleName?: string }).roleName;
  try {
    const summary = await NotificationsService.getSummary(
      {
        userId: user.id,
        userName: user.name,
        userEmail: user.email,
        roleName,
        isSuperAdmin: isSuperAdminRole(roleName),
        permissions: ((user.permissions as PermissionRecord[]) || []) as PermissionRecord[],
      },
      forceRefresh
    );
    return apiSuccess(summary);
  } catch (err: any) {
    console.error("[Notifications API GET] Error:", err);
    return apiError(err?.message || "Failed to load notifications", 500);
  }
}
