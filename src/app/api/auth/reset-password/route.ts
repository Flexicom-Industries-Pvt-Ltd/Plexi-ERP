import { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, apiSuccess } from "@/lib/api-response";
import { rateLimit } from "@/lib/rate-limit";
import { PasswordResetService } from "@/services/password-reset.service";

export const dynamic = "force-dynamic";

const ConfirmSchema = z.object({
  token: z.string().trim().min(32, "Invalid reset token."),
  newPassword: z
    .string()
    .min(8, "Password must be at least 8 characters long.")
    .max(128, "Password is too long."),
});

export async function GET(request: NextRequest) {
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "unknown";

  const rl = await rateLimit(`pwd-validate:${ip}`, {
    maxRequests: 30,
    windowSeconds: 900,
  });
  if (!rl.success) {
    return apiError("Too many requests. Please wait before retrying.", 429);
  }

  const token = new URL(request.url).searchParams.get("token") || "";
  const status = await PasswordResetService.validateToken(token);
  return apiSuccess(status);
}

export async function POST(request: NextRequest) {
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "unknown";
  const userAgent = request.headers.get("user-agent");

  const rl = await rateLimit(`pwd-confirm:${ip}`, {
    maxRequests: 10,
    windowSeconds: 900,
  });
  if (!rl.success) {
    return apiError("Too many reset attempts. Please try again later.", 429);
  }

  try {
    const body = await request.json();
    const parsed = ConfirmSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(
        parsed.error.issues[0]?.message || "Invalid reset payload.",
        400
      );
    }

    const res = await PasswordResetService.confirmReset({
      rawToken: parsed.data.token,
      newPassword: parsed.data.newPassword,
      ip,
      userAgent,
    });

    if (!res.ok) {
      return apiError(res.error, 400);
    }

    return apiSuccess({ reset: true });
  } catch (error) {
    console.error("[ResetPassword API] Failed:", error);
    return apiError("Unable to update password.", 500);
  }
}
