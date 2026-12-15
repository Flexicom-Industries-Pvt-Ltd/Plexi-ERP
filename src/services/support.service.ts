import { randomBytes } from "crypto";
import { ApiError } from "@/lib/exceptions";
import { logEvent } from "@/lib/logging";
import { MailService } from "@/services/mail.service";
import { buildSupportTicketEmail } from "@/lib/mail/email-templates";

export const MAX_SUPPORT_ATTACHMENT_BYTES = 3 * 1024 * 1024; // 3 MB

export interface ValidatedAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
}

function sanitizeHeaderName(val: string): string {
  return val.replace(/[\r\n"<>]/g, " ").trim().slice(0, 80);
}

/**
 * Validates image attachments strictly by binary magic bytes (PNG, JPEG, WebP)
 * rather than trusting client-supplied MIME headers or file extensions.
 */
export function detectSafeImageType(buf: Buffer): { ext: string; mime: string } | null {
  if (buf.length < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { ext: "png", mime: "image/png" };
  }

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: "jpg", mime: "image/jpeg" };
  }

  // WebP: RIFF....WEBP
  if (
    buf.toString("ascii", 0, 4) === "RIFF" &&
    buf.toString("ascii", 8, 12) === "WEBP"
  ) {
    return { ext: "webp", mime: "image/webp" };
  }

  return null;
}

export class SupportService {
  static async submitTicket(params: {
    reporterName: string;
    reporterEmail: string;
    subject: string;
    message: string;
    pageUrl?: string;
    userId?: string;
    userRole?: string;
    ip?: string | null;
    userAgent?: string | null;
    attachment?: ValidatedAttachment | null;
  }): Promise<{
    ticketRef: string;
    deliveredByEmail: boolean;
    recipientEmail: string;
    supportPhone: string;
    trackingUrl?: string;
    portalPersisted?: boolean;
    emailWarning?: string | null;
  }> {
    const cleanName = sanitizeHeaderName(params.reporterName) || "ERP User";
    const cleanEmail = params.reporterEmail.trim().toLowerCase();

    const portalUrl = process.env.SUPPORT_PORTAL_URL?.trim().replace(/\/+$/, "");
    const portalKey = process.env.SUPPORT_PORTAL_API_KEY?.trim();

    if (portalUrl && portalKey) {
      try {
        const fd = new FormData();
        fd.set("reporterName", cleanName);
        fd.set("reporterEmail", cleanEmail);
        if (params.userRole) fd.set("reporterRole", params.userRole);
        fd.set("subject", params.subject.trim());
        fd.set("description", params.message.trim());
        if (params.pageUrl) fd.set("pageUrl", params.pageUrl);
        if (params.ip) fd.set("clientIp", params.ip);
        fd.set(
          "source",
          params.pageUrl?.includes("/login") ? "LOGIN" : "IN_APP"
        );
        if (params.attachment) {
          fd.set(
            "screenshot",
            new Blob([new Uint8Array(params.attachment.content)], {
              type: params.attachment.contentType,
            }),
            params.attachment.filename
          );
        }

        const ingestRes = await fetch(`${portalUrl}/api/v1/ingest/tickets`, {
          method: "POST",
          headers: { "x-app-key": portalKey },
          body: fd,
          signal: AbortSignal.timeout(10000),
        });
        const json = await ingestRes.json().catch(() => null);

        if (ingestRes.ok && json?.data?.ticketRef) {
          await logEvent({
            userId: params.userId,
            module: "SUPPORT",
            severity: "NOTICE",
            action: "IT_SUPPORT_TICKET_SENT_TO_PORTAL",
            payload: {
              ticketRef: json.data.ticketRef,
              reporterName: cleanName,
              reporterEmail: cleanEmail,
              subject: params.subject,
              deliveredByEmail: Boolean(json.data.deliveredByEmail),
              trackingUrl: json.data.trackingUrl || null,
            },
            ip: params.ip,
            userAgent: params.userAgent,
          }).catch(() => {});

          return {
            ticketRef: json.data.ticketRef,
            deliveredByEmail: Boolean(json.data.deliveredByEmail),
            recipientEmail: json.data.recipientEmail || "",
            supportPhone: json.data.supportPhone || "",
            trackingUrl: json.data.trackingUrl || undefined,
            portalPersisted: true,
            emailWarning: json.data.emailWarning || null,
          };
        }
      } catch (err) {
        console.warn("[SupportService] Portal ingest unavailable, falling back to local SMTP:", err);
      }
    }

    const ticketRef = `SUP-${randomBytes(4).toString("hex").toUpperCase()}`;
    const cfg = await MailService.getRuntimeConfig();

    const replyToHeader = `"${cleanName}" <${cleanEmail}>`;

    if (!cfg.enabled || !cfg.host || !cfg.user || !cfg.pass) {
      await logEvent({
        userId: params.userId,
        module: "SUPPORT",
        severity: "WARN",
        action: "IT_SUPPORT_TICKET_REJECTED_NO_SMTP",
        payload: {
          ticketRef,
          reporterName: cleanName,
          reporterEmail: cleanEmail,
          subject: params.subject,
          pageUrl: params.pageUrl || null,
        },
        ip: params.ip,
        userAgent: params.userAgent,
      }).catch(() => {});

      throw new ApiError(
        "Outgoing email (SMTP) is not configured yet. Ask your System Administrator to enable it in Organization Settings → Email & SMTP.",
        422,
        "SMTP_NOT_CONFIGURED"
      );
    }

    const recipientEmail = cfg.supportEmail.trim();
    if (!recipientEmail) {
      await logEvent({
        userId: params.userId,
        module: "SUPPORT",
        severity: "WARN",
        action: "IT_SUPPORT_TICKET_REJECTED_NO_RECIPIENT",
        payload: {
          ticketRef,
          reporterName: cleanName,
          reporterEmail: cleanEmail,
          subject: params.subject,
        },
        ip: params.ip,
        userAgent: params.userAgent,
      }).catch(() => {});

      throw new ApiError(
        "IT Support recipient email is not configured yet. Ask your System Administrator to set it under Organization Settings → IT Support Desk.",
        422,
        "SUPPORT_EMAIL_NOT_CONFIGURED"
      );
    }

    const rendered = buildSupportTicketEmail({
      ticketRef,
      reporterName: cleanName,
      reporterEmail: cleanEmail,
      userRole: params.userRole,
      pageUrl: params.pageUrl,
      ipAddress: params.ip,
      subject: params.subject.trim(),
      message: params.message,
      attachmentFilename: params.attachment?.filename,
    });

    try {
      await MailService.sendMail({
        to: recipientEmail,
        replyTo: replyToHeader,
        subject: `[${ticketRef}] ${params.subject.trim()}`,
        text: rendered.text,
        html: rendered.html,
        attachments: params.attachment ? [params.attachment] : undefined,
      });
    } catch (err) {
      await logEvent({
        userId: params.userId,
        module: "SUPPORT",
        severity: "ERROR",
        action: "IT_SUPPORT_TICKET_DELIVERY_FAILED",
        payload: {
          ticketRef,
          recipientEmail,
          error: err instanceof Error ? err.message : "SMTP delivery failed",
        },
        ip: params.ip,
        userAgent: params.userAgent,
      }).catch(() => {});

      if (err instanceof ApiError) throw err;
      throw new ApiError(
        err instanceof Error ? err.message : "Failed to deliver email to IT Support.",
        502,
        "SMTP_DELIVERY_FAILED"
      );
    }

    await logEvent({
      userId: params.userId,
      module: "SUPPORT",
      severity: "NOTICE",
      action: "IT_SUPPORT_TICKET_SENT",
      payload: {
        ticketRef,
        reporterName: cleanName,
        reporterEmail: cleanEmail,
        subject: params.subject,
        pageUrl: params.pageUrl || null,
        hasAttachment: Boolean(params.attachment),
        attachmentName: params.attachment?.filename || null,
        recipientEmail,
      },
      ip: params.ip,
      userAgent: params.userAgent,
    }).catch(() => {});

    return {
      ticketRef,
      deliveredByEmail: true,
      recipientEmail,
      supportPhone: cfg.supportPhone,
    };
  }
}
