import { NextRequest } from "next/server";
import { z } from "zod";
import { Module } from "@/generated/prisma";
import { requireApiAuth } from "@/lib/api-auth";
import { apiError, apiSuccess } from "@/lib/api-response";
import { logEvent } from "@/lib/logging";
import { SystemHealthService } from "@/services/system-health.service";

export const dynamic = "force-dynamic";

const MaintenanceActionSchema = z.object({
  action: z.enum(["CLEAR_CACHE", "PRUNE_LOGS", "PRUNE_PHOTOS"]),
});

export async function GET(request: NextRequest) {
  const startedAt = Date.now();
  const authResult = await requireApiAuth({
    module: Module.SETTINGS,
    action: "canRead",
  });
  if (!authResult.ok) return authResult.response;

  try {
    const snapshot = await SystemHealthService.getSnapshot();
    const ip =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      request.headers.get("x-real-ip") ||
      null;

    await logEvent({
      userId: authResult.user.id,
      module: "SETTINGS",
      severity: "INFO",
      action: "SYSTEM_HEALTH_READ",
      payload: {
        overallStatus: snapshot.overallStatus,
        dbStatus: snapshot.database.status,
        errors24h: snapshot.errors24h,
      },
      durationMs: Date.now() - startedAt,
      httpMethod: "GET",
      url: request.url,
      statusCode: 200,
      ip,
      userAgent: request.headers.get("user-agent"),
    }).catch(() => {});

    return apiSuccess(snapshot);
  } catch (err: any) {
    console.error("[SystemHealth API GET] Error:", err);
    return apiError(err?.message || "Failed to load system health snapshot", 500);
  }
}

export async function POST(request: NextRequest) {
  const authResult = await requireApiAuth({
    module: Module.SETTINGS,
    action: "canUpdate",
  });
  if (!authResult.ok) return authResult.response;

  try {
    const body = await request.json().catch(() => ({}));
    const parsed = MaintenanceActionSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(
        parsed.error.issues[0]?.message || "Invalid maintenance action",
        400
      );
    }

    const ip =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      request.headers.get("x-real-ip") ||
      null;

    const result = await SystemHealthService.runMaintenanceAction(
      parsed.data.action,
      {
        userId: authResult.user.id,
        ip,
        userAgent: request.headers.get("user-agent"),
      }
    );

    return apiSuccess(result);
  } catch (err: any) {
    console.error("[SystemHealth API POST] Error:", err);
    return apiError(err?.message || "Maintenance action failed", 500);
  }
}
