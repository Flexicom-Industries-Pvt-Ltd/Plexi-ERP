import { NextRequest } from "next/server";
import { apiError, apiSuccess } from "@/lib/api-response";
import { verifyBiometricWebhookRequest } from "@/lib/hr/webhook-auth";
import {
  AckBiometricCommandSchema,
  BiometricCommandService,
} from "@/services/biometric-command.service";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const webhookAuth = verifyBiometricWebhookRequest(request);
  if (!webhookAuth.ok) return webhookAuth.response;

  try {
    const body = await request.json().catch(() => null);
    const parsed = AckBiometricCommandSchema.safeParse(body);
    if (!parsed.success) {
      return apiError("Invalid command acknowledgment payload", 400);
    }

    const updated = await BiometricCommandService.completeCommand(parsed.data);
    return apiSuccess({ command: updated });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to acknowledge command";
    const status = msg.includes("not found") ? 404 : 500;
    return apiError(msg, status);
  }
}
