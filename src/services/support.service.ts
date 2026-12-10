import { randomBytes } from "crypto";
import { logEvent } from "@/lib/logging";
import { MailService } from "@/services/mail.service";

export const MAX_SUPPORT_ATTACHMENT_BYTES = 3 * 1024 * 1024; // 3 MB

export interface ValidatedAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
}

function escapeHtml(val: string): string {
  return val
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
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
  }> {
    const ticketRef = `SUP-${randomBytes(4).toString("hex").toUpperCase()}`;
    const cfg = await MailService.getRuntimeConfig();
    const recipientEmail = cfg.supportEmail || cfg.fromEmail || cfg.user || "";

    const cleanName = sanitizeHeaderName(params.reporterName) || "ERP User";
    const cleanEmail = params.reporterEmail.trim().toLowerCase();
    const replyToHeader = `"${cleanName}" <${cleanEmail}>`;

    let deliveredByEmail = false;
    if (cfg.enabled && recipientEmail) {
      const textLines = [
        `Ticket Ref: ${ticketRef}`,
        `From User: ${cleanName} <${cleanEmail}>`,
        params.userRole ? `Role: ${params.userRole}` : null,
        params.pageUrl ? `Page: ${params.pageUrl}` : null,
        params.ip ? `Client IP: ${params.ip}` : null,
        `Attachment: ${params.attachment ? params.attachment.filename : "None"}`,
        "",
        "Message:",
        params.message,
      ].filter((line): line is string => line !== null);

      const htmlBody = `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 600px; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px; color: #0f172a;">
          <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #e2e8f0; padding-bottom: 12px; margin-bottom: 16px;">
            <h2 style="margin: 0; font-size: 16px;">IT Support Ticket • ${escapeHtml(ticketRef)}</h2>
          </div>
          <p style="margin: 0 0 8px; font-size: 13px; color: #334155;">
            <strong>Reporter:</strong> ${escapeHtml(cleanName)} (&lt;${escapeHtml(cleanEmail)}&gt;)
          </p>
          ${
            params.userRole
              ? `<p style="margin: 0 0 8px; font-size: 13px; color: #334155;"><strong>Role:</strong> ${escapeHtml(params.userRole)}</p>`
              : ""
          }
          ${
            params.pageUrl
              ? `<p style="margin: 0 0 8px; font-size: 13px; color: #334155;"><strong>Page:</strong> ${escapeHtml(params.pageUrl)}</p>`
              : ""
          }
          <div style="margin-top: 14px; padding: 14px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; font-size: 13px; color: #0f172a; white-space: pre-wrap; line-height: 1.55;">
${escapeHtml(params.message)}
          </div>
          <p style="margin: 14px 0 0; font-size: 11px; color: #64748b;">
            Hit Reply in your inbox to respond directly to ${escapeHtml(cleanEmail)}.
            ${params.attachment ? ` Screenshot attached: ${escapeHtml(params.attachment.filename)}.` : ""}
          </p>
        </div>
      `;

      const mailRes = await MailService.sendMail({
        to: recipientEmail,
        replyTo: replyToHeader,
        subject: `[${ticketRef}] ${params.subject.trim()}`,
        text: textLines.join("\n"),
        html: htmlBody,
        attachments: params.attachment ? [params.attachment] : undefined,
      }).catch((err) => {
        console.error("[SupportService] Email dispatch failed:", err);
        return { ok: false };
      });

      deliveredByEmail = Boolean(mailRes.ok);
    }

    await logEvent({
      userId: params.userId,
      module: "SUPPORT",
      severity: deliveredByEmail ? "NOTICE" : "WARN",
      action: deliveredByEmail
        ? "IT_SUPPORT_TICKET_SENT"
        : "IT_SUPPORT_TICKET_LOGGED_ONLY",
      payload: {
        ticketRef,
        reporterName: cleanName,
        reporterEmail: cleanEmail,
        subject: params.subject,
        pageUrl: params.pageUrl || null,
        hasAttachment: Boolean(params.attachment),
        attachmentName: params.attachment?.filename || null,
        recipientEmail,
        deliveredByEmail,
      },
      ip: params.ip,
      userAgent: params.userAgent,
    }).catch(() => {});

    return {
      ticketRef,
      deliveredByEmail,
      recipientEmail,
      supportPhone: cfg.supportPhone,
    };
  }
}
