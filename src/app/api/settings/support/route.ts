import { NextRequest } from "next/server";
import { requireApiAuth } from "@/lib/api-auth";
import { apiError, apiSuccess } from "@/lib/api-response";
import { logEvent } from "@/lib/logging";
import { MailService, SupportSettingsSchema } from "@/services/mail.service";
import { Module } from "@/generated/prisma";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireApiAuth({ module: Module.SETTINGS, action: "canRead" });
  if (!auth.ok) return auth.response;

  try {
    const support = await MailService.getSupportContact();
    return apiSuccess(support);
  } catch {
    return apiError("Failed to load IT Support Desk settings", 500);
  }
}

export async function PUT(request: NextRequest) {
  const auth = await requireApiAuth({ module: Module.SETTINGS, action: "canUpdate" });
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json();
    const parsed = SupportSettingsSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(
        parsed.error.issues[0]?.message || "Invalid IT support contact",
        400
      );
    }

    const updated = await MailService.saveSupportSettings(parsed.data, auth.user.id);

    await logEvent({
      userId: auth.user.id,
      module: "SETTINGS",
      severity: "INFO",
      action: "IT_SUPPORT_SETTINGS_UPDATED",
      payload: {
        supportEmail: updated.supportEmail,
        supportPhone: updated.supportPhone,
      },
      httpMethod: "PUT",
      url: request.url,
      statusCode: 200,
    }).catch(() => {});

    return apiSuccess(updated);
  } catch {
    return apiError("Failed to save IT Support Desk settings", 500);
  }
}
