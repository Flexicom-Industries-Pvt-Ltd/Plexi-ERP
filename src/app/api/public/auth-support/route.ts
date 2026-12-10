import { NextRequest } from "next/server";
import { apiError, apiSuccess } from "@/lib/api-response";
import { rateLimit } from "@/lib/rate-limit";
import { MailService } from "@/services/mail.service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "unknown";

  const rl = await rateLimit(`auth-support:${ip}`, {
    maxRequests: 60,
    windowSeconds: 60,
  });
  if (!rl.success) {
    return apiError("Too many requests. Please try again shortly.", 429);
  }

  try {
    const support = await MailService.getSupportContact();
    return apiSuccess(support);
  } catch {
    return apiSuccess({ smtpEnabled: false, supportEmail: "", supportPhone: "" });
  }
}
