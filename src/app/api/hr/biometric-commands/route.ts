import { NextRequest } from "next/server";
import { Module } from "@/generated/prisma";
import { requireApiAuth } from "@/lib/api-auth";
import { apiError, apiSuccess } from "@/lib/api-response";
import {
  BiometricCommandService,
  QueueBiometricCommandSchema,
} from "@/services/biometric-command.service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth({
    module: [Module.HR, Module.SETTINGS, Module.DATA_CENTRE],
    action: "canRead",
  });
  if (!auth.ok) return auth.response;

  try {
    const { searchParams } = new URL(request.url);
    const data = await BiometricCommandService.listCommands({
      status: searchParams.get("status") || undefined,
      commandType: searchParams.get("commandType") || undefined,
      limit: Number(searchParams.get("limit") || 60),
    });
    return apiSuccess(data);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to load biometric commands";
    return apiError(msg, 500);
  }
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const parsed = QueueBiometricCommandSchema.safeParse(body);
  if (!parsed.success) {
    return apiError(
      parsed.error.issues[0]?.message || "Invalid biometric command payload",
      400
    );
  }

  const requiredAction =
    parsed.data.commandType === "DELETE_USER"
      ? "canDelete"
      : parsed.data.commandType === "GET_USER_DETAILS" ||
        parsed.data.commandType === "GET_USER_IMAGE" ||
        parsed.data.commandType === "GET_COMMANDS"
      ? "canRead"
      : "canUpdate";

  const auth = await requireApiAuth({
    module: [Module.HR, Module.SETTINGS, Module.DATA_CENTRE],
    action: requiredAction,
  });
  if (!auth.ok) return auth.response;

  try {
    const user = auth.user as { id?: string; name?: string; email?: string };
    const ip =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      request.headers.get("x-real-ip") ||
      null;

    const commands = await BiometricCommandService.queueCommands(parsed.data, {
      userId: user.id || null,
      userName: user.name || user.email || "HR Admin",
      ip,
    });

    return apiSuccess(
      {
        message: `Queued ${commands.length} ${parsed.data.commandType} command(s) for terminal sync.`,
        commands,
      },
      { status: 201 }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to queue biometric command";
    return apiError(msg, 500);
  }
}
