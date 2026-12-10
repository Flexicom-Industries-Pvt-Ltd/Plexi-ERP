import { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, apiSuccess } from "@/lib/api-response";
import { ApiError } from "@/lib/exceptions";
import { rateLimit } from "@/lib/rate-limit";
import { PasswordResetService } from "@/services/password-reset.service";

export const dynamic = "force-dynamic";

const RequestSchema = z.object({
  email: z.string().trim().email("Enter a valid corporate email address."),
});

export async function POST(request: NextRequest) {
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "unknown";
  const userAgent = request.headers.get("user-agent");

  const ipLimit = await rateLimit(`pwd-reset-ip:${ip}`, {
    maxRequests: 5,
    windowSeconds: 900,
  });
  if (!ipLimit.success) {
    return apiError(
      "Too many password reset attempts from this network. Please wait 15 minutes.",
      429
    );
  }

  try {
    const body = await request.json();
    const parsed = RequestSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(
        parsed.error.issues[0]?.message || "Valid email is required.",
        400
      );
    }

    const emailKey = parsed.data.email.toLowerCase();
    const emailLimit = await rateLimit(`pwd-reset-email:${emailKey}`, {
      maxRequests: 3,
      windowSeconds: 900,
    });
    if (!emailLimit.success) {
      return apiError(
        "Reset already requested recently for this email. Please wait before trying again.",
        429
      );
    }

    const proto =
      request.headers.get("x-forwarded-proto") ||
      request.nextUrl.protocol.replace(":", "") ||
      "https";
    const host =
      request.headers.get("x-forwarded-host") ||
      request.headers.get("host") ||
      request.nextUrl.host;
    const originUrl = host ? `${proto}://${host}` : request.nextUrl.origin;

    const result = await PasswordResetService.requestReset({
      email: emailKey,
      originUrl,
      ip,
      userAgent,
    });

    return apiSuccess(result);
  } catch (error) {
    if (error instanceof ApiError) {
      return apiError(error.message, error.statusCode, { code: error.code });
    }
    console.error("[ForgotPassword API] Failed:", error);
    return apiError("Unable to process password reset right now.", 500);
  }
}
