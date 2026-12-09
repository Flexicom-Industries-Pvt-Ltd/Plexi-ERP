import { NextRequest } from "next/server";
import { requireApiAuth, isSuperAdminRole } from "@/lib/api-auth";
import { apiError, apiSuccess } from "@/lib/api-response";
import { logEvent } from "@/lib/logging";
import { DashboardService, DashboardScope } from "@/services/dashboard.service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const startedAt = Date.now();

  const authResult = await requireApiAuth();
  if (!authResult.ok) {
    return authResult.response;
  }

  const { user } = authResult;
  const { searchParams } = new URL(request.url);
  const rawScope = searchParams.get("scope");
  const scope: DashboardScope = rawScope === "yesterday" ? "yesterday" : "today";
  const forceRefresh = searchParams.get("refresh") === "1";

  const roleName = user.role || (user as { roleName?: string }).roleName;
  const isSuperAdmin = isSuperAdminRole(roleName);
  const permissions =
    (user.permissions as Array<{ module: string; canRead?: boolean }>) || [];

  try {
    const overview = await DashboardService.getOverview({
      isSuperAdmin,
      permissions,
      scope,
      forceRefresh,
    });

    const ip =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      request.headers.get("x-real-ip") ||
      null;

    await logEvent({
      userId: user.id,
      module: "DASHBOARD",
      severity: "INFO",
      action: "DASHBOARD_OVERVIEW_READ",
      payload: { scope, forceRefresh, dateKey: overview.dateKey },
      durationMs: Date.now() - startedAt,
      httpMethod: "GET",
      url: request.url,
      statusCode: 200,
      ip,
      userAgent: request.headers.get("user-agent"),
    }).catch(() => {});

    return apiSuccess(overview);
  } catch (error) {
    console.error("[DashboardOverview API] Failed:", error);
    return apiError("Failed to load dashboard overview", 500);
  }
}
