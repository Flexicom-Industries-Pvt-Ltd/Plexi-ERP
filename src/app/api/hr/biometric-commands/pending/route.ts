import { NextRequest } from "next/server";
import { apiError, apiSuccess } from "@/lib/api-response";
import { verifyBiometricWebhookRequest } from "@/lib/hr/webhook-auth";
import { BiometricCommandService } from "@/services/biometric-command.service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const webhookAuth = verifyBiometricWebhookRequest(request);
  if (!webhookAuth.ok) return webhookAuth.response;

  try {
    const { searchParams } = new URL(request.url);
    const limit = Number(searchParams.get("limit") || 20);
    const commands = await BiometricCommandService.claimPendingCommands(limit);
    return apiSuccess({ commands, count: commands.length });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to claim pending commands";
    return apiError(msg, 500);
  }
}
