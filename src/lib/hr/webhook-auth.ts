import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { apiError } from "@/lib/api-response";

function constantTimeMatch(expected: string, provided: string): boolean {
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(provided, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export type WebhookAuthResult =
  | { ok: true }
  | { ok: false; response: NextResponse };

/**
 * Verifies inbound TimeWatch / factory sync webhook credentials with fail-closed semantics (ERP-021).
 */
export function verifyBiometricWebhookRequest(request: NextRequest): WebhookAuthResult {
  const webhookSecret = process.env.TIMEWATCH_WEBHOOK_SECRET || process.env.TIMEWATCH_API_KEY;
  if (!webhookSecret) {
    return {
      ok: false,
      response: apiError(
        "Unauthorized: Biometric webhook secret is not configured on server",
        401
      ),
    };
  }

  const authHeader =
    request.headers.get("x-webhook-secret") ||
    request.headers.get("x-api-key") ||
    request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");

  if (!authHeader || !constantTimeMatch(webhookSecret, authHeader)) {
    return {
      ok: false,
      response: apiError("Unauthorized: Invalid webhook secret or API key", 401),
    };
  }

  return { ok: true };
}
