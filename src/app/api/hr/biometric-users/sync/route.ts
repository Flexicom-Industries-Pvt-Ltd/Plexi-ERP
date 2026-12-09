import { NextRequest } from "next/server";
import { apiError, apiSuccess } from "@/lib/api-response";
import { verifyBiometricWebhookRequest } from "@/lib/hr/webhook-auth";
import { BiometricCommandService } from "@/services/biometric-command.service";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const webhookAuth = verifyBiometricWebhookRequest(request);
  if (!webhookAuth.ok) return webhookAuth.response;

  try {
    const body = await request.json().catch(() => null);
    const users = Array.isArray(body) ? body : body?.users;
    if (!Array.isArray(users) || users.length === 0) {
      return apiError("Invalid or empty users array", 400);
    }
    if (users.length > 500) {
      return apiError("Payload too large: Maximum 500 users per batch", 413);
    }

    const res = await BiometricCommandService.syncTerminalUsers(users);
    return apiSuccess({ message: `Synced ${res.synced} biometric user(s).`, ...res });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to sync terminal users";
    return apiError(msg, 500);
  }
}
