import { NextRequest } from "next/server";
import { auth } from "@/auth";
import { apiError, apiSuccess } from "@/lib/api-response";
import { ApiError } from "@/lib/exceptions";
import { rateLimit } from "@/lib/rate-limit";
import {
  detectSafeImageType,
  MAX_SUPPORT_ATTACHMENT_BYTES,
  SupportService,
  ValidatedAttachment,
} from "@/services/support.service";
import { z } from "zod";

export const dynamic = "force-dynamic";

const TicketFieldsSchema = z.object({
  reporterName: z.string().trim().min(2, "Your name is required.").max(80),
  reporterEmail: z.string().trim().email("Enter a valid reply email address.").max(150),
  subject: z.string().trim().min(3, "Subject must be at least 3 characters.").max(140),
  message: z.string().trim().min(10, "Describe the issue in at least 10 characters.").max(4000),
  pageUrl: z.string().trim().max(300).optional(),
});

export async function POST(request: NextRequest) {
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "unknown";
  const userAgent = request.headers.get("user-agent");

  const rl = await rateLimit(`support-ticket:${ip}`, {
    maxRequests: 3,
    windowSeconds: 900,
  });
  if (!rl.success) {
    return apiError(
      "Support ticket limit reached. Please wait a few minutes or call IT Support directly.",
      429
    );
  }

  try {
    const formData = await request.formData();
    const fields = TicketFieldsSchema.safeParse({
      reporterName: String(formData.get("reporterName") || ""),
      reporterEmail: String(formData.get("reporterEmail") || ""),
      subject: String(formData.get("subject") || ""),
      message: String(formData.get("message") || ""),
      pageUrl: String(formData.get("pageUrl") || ""),
    });

    if (!fields.success) {
      return apiError(
        fields.error.issues[0]?.message || "Please complete all required fields.",
        400
      );
    }

    let attachment: ValidatedAttachment | null = null;
    const rawFile = formData.get("screenshot");
    if (rawFile && rawFile instanceof File && rawFile.size > 0) {
      if (rawFile.size > MAX_SUPPORT_ATTACHMENT_BYTES) {
        return apiError("Screenshot must be 3 MB or smaller.", 400);
      }
      const buffer = Buffer.from(await rawFile.arrayBuffer());
      const detected = detectSafeImageType(buffer);
      if (!detected) {
        return apiError(
          "Only valid PNG, JPEG, or WebP screenshot images are allowed.",
          400
        );
      }
      const baseName =
        (rawFile.name || "screenshot")
          .replace(/\.[^.]+$/, "")
          .replace(/[^a-zA-Z0-9_-]/g, "_")
          .slice(0, 40) || "screenshot";
      attachment = {
        filename: `${baseName}.${detected.ext}`,
        content: buffer,
        contentType: detected.mime,
      };
    }

    const session = await auth().catch(() => null);
    const result = await SupportService.submitTicket({
      reporterName: fields.data.reporterName,
      reporterEmail: fields.data.reporterEmail,
      subject: fields.data.subject,
      message: fields.data.message,
      pageUrl: fields.data.pageUrl || undefined,
      userId: session?.user?.id,
      userRole: session?.user?.role,
      ip,
      userAgent,
      attachment,
    });

    return apiSuccess(result);
  } catch (error) {
    if (error instanceof ApiError) {
      return apiError(error.message, error.statusCode, { code: error.code });
    }
    console.error("[SupportTicket API] Failed:", error);
    return apiError("Failed to submit IT support request.", 500);
  }
}
