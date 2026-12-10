import { NextRequest } from "next/server";
import { z } from "zod";
import { requireApiAuth } from "@/lib/api-auth";
import { apiError, apiSuccess } from "@/lib/api-response";
import { ApiError } from "@/lib/exceptions";
import { logEvent } from "@/lib/logging";
import { MailService, SmtpSettingsSchema } from "@/services/mail.service";
import { Module } from "@/generated/prisma";

export const dynamic = "force-dynamic";

const TestEmailSchema = z.object({
  testEmail: z.string().trim().email("Enter a valid recipient email address."),
});

export async function GET() {
  const auth = await requireApiAuth({ module: Module.SETTINGS, action: "canRead" });
  if (!auth.ok) return auth.response;

  try {
    const settings = await MailService.getPublicSettings();
    return apiSuccess(settings);
  } catch (error) {
    console.error("[SMTP Settings GET] Failed:", error);
    return apiError("Failed to load SMTP settings", 500);
  }
}

export async function PUT(request: NextRequest) {
  const auth = await requireApiAuth({ module: Module.SETTINGS, action: "canUpdate" });
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json();
    const parsed = SmtpSettingsSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(
        parsed.error.issues[0]?.message || "Invalid SMTP configuration",
        400,
        {
          code: "VALIDATION_ERROR",
          validationErrors: parsed.error.flatten().fieldErrors as Record<string, string[]>,
        }
      );
    }

    const updated = await MailService.saveSettings(parsed.data, auth.user.id);

    await logEvent({
      userId: auth.user.id,
      module: "SETTINGS",
      severity: "WARN",
      action: "SMTP_SETTINGS_UPDATED",
      payload: {
        enabled: updated.enabled,
        host: updated.host,
        port: updated.port,
        secure: updated.secure,
        user: updated.user,
        fromEmail: updated.fromEmail,
        supportEmail: updated.supportEmail,
        passwordUpdated: Boolean(parsed.data.pass?.trim()),
      },
      httpMethod: "PUT",
      url: request.url,
      statusCode: 200,
    }).catch(() => {});

    return apiSuccess(updated);
  } catch (error) {
    if (error instanceof ApiError) {
      return apiError(error.message, error.statusCode, { code: error.code });
    }
    console.error("[SMTP Settings PUT] Failed:", error);
    return apiError("Failed to save SMTP settings", 500);
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireApiAuth({ module: Module.SETTINGS, action: "canUpdate" });
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json();
    const parsed = TestEmailSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(
        parsed.error.issues[0]?.message || "Valid test email is required",
        400
      );
    }

    const result = await MailService.sendTestEmail(parsed.data.testEmail);

    await logEvent({
      userId: auth.user.id,
      module: "SETTINGS",
      severity: "INFO",
      action: "SMTP_TEST_EMAIL_SENT",
      payload: { to: parsed.data.testEmail, messageId: result.messageId },
      httpMethod: "POST",
      url: request.url,
      statusCode: 200,
    }).catch(() => {});

    return apiSuccess({
      sent: true,
      messageId: result.messageId || null,
    });
  } catch (error) {
    if (error instanceof ApiError) {
      return apiError(error.message, error.statusCode, { code: error.code });
    }
    const message =
      error instanceof Error ? error.message : "Failed to send test email";
    return apiError(message, 400);
  }
}
