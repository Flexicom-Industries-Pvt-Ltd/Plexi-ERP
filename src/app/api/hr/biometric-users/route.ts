import { NextRequest } from "next/server";
import { Module } from "@/generated/prisma";
import { requireApiAuth } from "@/lib/api-auth";
import { apiError, apiSuccess } from "@/lib/api-response";
import { BiometricCommandService } from "@/services/biometric-command.service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth({
    module: [Module.HR, Module.SETTINGS, Module.DATA_CENTRE],
    action: "canRead",
  });
  if (!auth.ok) return auth.response;

  try {
    const { searchParams } = new URL(request.url);
    const data = await BiometricCommandService.listTerminalUsers({
      q: searchParams.get("q") || undefined,
      deviceSerial: searchParams.get("deviceSerial") || undefined,
      includeDeleted: searchParams.get("includeDeleted") === "true",
      limit: Number(searchParams.get("limit") || 200),
    });
    return apiSuccess(data);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to load biometric terminal users";
    return apiError(msg, 500);
  }
}
