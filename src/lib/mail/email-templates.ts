import fs from "fs";
import path from "path";
import type { MailAttachment } from "@/services/mail.service";

export const INLINE_LOGO_CID = "flexicom-logo@plexi";

let cachedLogoBuffer: Buffer | null | undefined;

export function getInlineLogoAttachment(): MailAttachment | null {
  if (cachedLogoBuffer === undefined) {
    try {
      const iconPath = path.join(process.cwd(), "public", "icon-192x192.png");
      if (fs.existsSync(iconPath)) {
        cachedLogoBuffer = fs.readFileSync(iconPath);
      } else {
        cachedLogoBuffer = null;
      }
    } catch {
      cachedLogoBuffer = null;
    }
  }
  if (!cachedLogoBuffer) return null;

  return {
    filename: "flexicom-logo.png",
    content: cachedLogoBuffer,
    contentType: "image/png",
    cid: INLINE_LOGO_CID,
    contentDisposition: "inline",
  };
}

export function escapeHtml(val: string): string {
  return val
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function formatIstTimestamp(date: Date = new Date()): string {
  try {
    return (
      new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Kolkata",
        weekday: "long",
        month: "long",
        day: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      }).format(date) + " IST"
    );
  } catch {
    return date.toISOString();
  }
}

export interface EmailMetaRow {
  label: string;
  value: string;
  mono?: boolean;
}

export interface BrandedEmailSpec {
  category: string;
  greeting: string;
  leadHtml: string;
  metaRows?: EmailMetaRow[];
  messageBox?: {
    title?: string;
    body: string;
  };
  cta?: {
    label: string;
    url: string;
  };
  closingHtml?: string;
  footerNote: string;
  textLines: string[];
}

export interface RenderedEmail {
  html: string;
  text: string;
  inlineAttachments: MailAttachment[];
}

export function renderBrandedEmail(spec: BrandedEmailSpec): RenderedEmail {
  const logoAttachment = getInlineLogoAttachment();
  const logoMarkup = logoAttachment
    ? `<img src="cid:${INLINE_LOGO_CID}" width="34" height="34" alt="Flexicom" style="display:block;border-radius:8px;border:1px solid #e2e8f0;" />`
    : `<div style="width:34px;height:34px;border-radius:8px;background:#0284c7;color:#ffffff;font-weight:700;font-size:16px;line-height:34px;text-align:center;">F</div>`;

  const metaHtml =
    spec.metaRows && spec.metaRows.length > 0
      ? `
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:20px 0;border:1px solid #e2e8f0;border-radius:10px;background-color:#f8fafc;border-collapse:separate;">
        ${spec.metaRows
          .map(
            (row, idx) => `
          <tr>
            <td style="padding:${idx === 0 ? "12px" : "8px"} 16px ${
              idx === spec.metaRows!.length - 1 ? "12px" : "8px"
            } 16px;width:136px;vertical-align:top;font-size:12px;font-weight:600;color:#64748b;${
              idx > 0 ? "border-top:1px solid #e2e8f0;" : ""
            }">
              ${escapeHtml(row.label)}
            </td>
            <td style="padding:${idx === 0 ? "12px" : "8px"} 16px ${
              idx === spec.metaRows!.length - 1 ? "12px" : "8px"
            } 8px;vertical-align:top;font-size:13px;color:#0f172a;${
              row.mono
                ? "font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:12px;"
                : ""
            }${idx > 0 ? "border-top:1px solid #e2e8f0;" : ""}">
              ${escapeHtml(row.value)}
            </td>
          </tr>`
          )
          .join("")}
      </table>`
      : "";

  const messageBoxHtml = spec.messageBox
    ? `
      <div style="margin:18px 0;padding:16px;border-radius:10px;border:1px solid #e2e8f0;background-color:#ffffff;">
        ${
          spec.messageBox.title
            ? `<div style="margin:0 0 8px;font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#64748b;">${escapeHtml(
                spec.messageBox.title
              )}</div>`
            : ""
        }
        <div style="margin:0;font-size:14px;line-height:1.65;color:#1e293b;white-space:pre-wrap;">${escapeHtml(
          spec.messageBox.body
        )}</div>
      </div>`
    : "";

  const ctaHtml = spec.cta
    ? `
      <table role="presentation" cellpadding="0" cellspacing="0" style="margin:22px 0 14px;">
        <tr>
          <td style="border-radius:8px;background-color:#0284c7;">
            <a href="${escapeHtml(spec.cta.url)}" style="display:inline-block;padding:12px 24px;font-size:14px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px;">
              ${escapeHtml(spec.cta.label)}
            </a>
          </td>
        </tr>
      </table>
      <p style="margin:0 0 16px;font-size:12px;color:#64748b;word-break:break-all;line-height:1.5;">
        If the button doesn&apos;t work, copy this link into your browser:<br />
        <a href="${escapeHtml(spec.cta.url)}" style="color:#0284c7;text-decoration:underline;">${escapeHtml(
          spec.cta.url
        )}</a>
      </p>`
    : "";

  const closingHtml = spec.closingHtml
    ? `<div style="margin:18px 0 0;font-size:13px;line-height:1.6;color:#475569;">${spec.closingHtml}</div>`
    : "";

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
</head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f1f5f9;padding:28px 14px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
          <!-- Top Brand Accent Stripe -->
          <tr>
            <td style="height:4px;background:linear-gradient(90deg,#0284c7 0%,#1d4ed8 100%);font-size:0;line-height:0;">&nbsp;</td>
          </tr>

          <!-- Header Logo + Module Tag -->
          <tr>
            <td style="padding:22px 28px 16px;border-bottom:1px solid #f1f5f9;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td style="vertical-align:middle;">
                    <table role="presentation" cellpadding="0" cellspacing="0">
                      <tr>
                        <td style="vertical-align:middle;padding-right:10px;">
                          ${logoMarkup}
                        </td>
                        <td style="vertical-align:middle;">
                          <div style="font-size:15px;font-weight:700;color:#0f172a;letter-spacing:-0.01em;line-height:1.2;">Flexicom ERP</div>
                          <div style="font-size:11px;color:#64748b;line-height:1.2;">Central Manufacturing System</div>
                        </td>
                      </tr>
                    </table>
                  </td>
                  <td align="right" style="vertical-align:middle;">
                    <span style="display:inline-block;padding:4px 10px;border-radius:999px;background-color:#f1f5f9;color:#334155;font-size:10px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;">
                      ${escapeHtml(spec.category)}
                    </span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Main Body -->
          <tr>
            <td style="padding:26px 28px 24px;">
              <h1 style="margin:0 0 14px;font-size:22px;font-weight:700;color:#0f172a;letter-spacing:-0.02em;line-height:1.25;">
                ${escapeHtml(spec.greeting)}
              </h1>
              <p style="margin:0 0 6px;font-size:14px;line-height:1.65;color:#334155;">
                ${spec.leadHtml}
              </p>
              ${metaHtml}
              ${messageBoxHtml}
              ${ctaHtml}
              ${closingHtml}
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding:16px 28px;background-color:#f8fafc;border-top:1px solid #e2e8f0;">
              <p style="margin:0 0 4px;font-size:12px;font-weight:600;color:#475569;">
                Flexicom Industries Pvt. Ltd.
              </p>
              <p style="margin:0;font-size:11px;color:#94a3b8;line-height:1.5;">
                ${escapeHtml(spec.footerNote)}
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return {
    html,
    text: spec.textLines.join("\n"),
    inlineAttachments: logoAttachment ? [logoAttachment] : [],
  };
}

export function buildSmtpTestEmail(params: {
  host: string;
  port: number;
  secure: boolean;
  senderEmail: string;
}): RenderedEmail {
  const timestamp = formatIstTimestamp();
  return renderBrandedEmail({
    category: "SMTP Verified",
    greeting: "Hi Administrator,",
    leadHtml: `Your outgoing mail server for <strong>Flexicom ERP</strong> was verified and successfully delivered this diagnostic test message.`,
    metaRows: [
      { label: "Mail Server", value: `${params.host}:${params.port}`, mono: true },
      { label: "Encryption", value: params.secure ? "SSL / TLS (Implicit)" : "STARTTLS" },
      { label: "Sender Identity", value: params.senderEmail },
      { label: "Verified At", value: timestamp },
    ],
    closingHtml:
      "Password reset links and IT Support desk tickets will now dispatch cleanly using this configuration.",
    footerNote: "Automated system check from Organization Settings → Email & SMTP.",
    textLines: [
      "Flexicom ERP — Outgoing Mail Server Verified",
      "",
      `Mail Server: ${params.host}:${params.port} (${params.secure ? "SSL/TLS" : "STARTTLS"})`,
      `Sender Identity: ${params.senderEmail}`,
      `Verified At: ${timestamp}`,
    ],
  });
}

export function buildPasswordResetEmail(params: {
  recipientName?: string | null;
  recipientEmail: string;
  resetUrl: string;
  ipAddress?: string | null;
}): RenderedEmail {
  const timestamp = formatIstTimestamp();
  const displayName = params.recipientName?.trim() || "Team Member";
  return renderBrandedEmail({
    category: "Account Security",
    greeting: `Hi ${displayName},`,
    leadHtml: `We received a request to reset the password for your Flexicom ERP account associated with <strong style="color:#0284c7;">${escapeHtml(
      params.recipientEmail
    )}</strong>.`,
    metaRows: [
      { label: "Account", value: params.recipientEmail },
      { label: "Link Validity", value: "15 minutes (single-use)" },
      ...(params.ipAddress
        ? [{ label: "Requested IP", value: params.ipAddress, mono: true }]
        : []),
      { label: "Timestamp", value: timestamp },
    ],
    cta: {
      label: "Reset My Password",
      url: params.resetUrl,
    },
    closingHtml:
      "If you did not request a password change, you can safely disregard this email—your existing password remains active. Contact IT Support immediately if you suspect unauthorized access.",
    footerNote: "Automated security alert from Flexicom ERP. Do not forward this link.",
    textLines: [
      `Hi ${displayName},`,
      "",
      `A password reset was requested for ${params.recipientEmail} on ${timestamp}.`,
      `Open this single-use link within 15 minutes: ${params.resetUrl}`,
      "",
      "If you did not request this, disregard this email and contact IT Support.",
    ],
  });
}

export function buildSupportTicketEmail(params: {
  ticketRef: string;
  reporterName: string;
  reporterEmail: string;
  userRole?: string;
  pageUrl?: string;
  ipAddress?: string | null;
  subject: string;
  message: string;
  attachmentFilename?: string;
}): RenderedEmail {
  const timestamp = formatIstTimestamp();
  const metaRows: EmailMetaRow[] = [
    { label: "Ticket ID", value: params.ticketRef, mono: true },
    { label: "Reporter", value: `${params.reporterName} (${params.reporterEmail})` },
    ...(params.userRole ? [{ label: "Role", value: params.userRole }] : []),
    ...(params.pageUrl ? [{ label: "Screen / Route", value: params.pageUrl, mono: true }] : []),
    ...(params.ipAddress ? [{ label: "Client IP", value: params.ipAddress, mono: true }] : []),
    {
      label: "Attachment",
      value: params.attachmentFilename
        ? `${params.attachmentFilename} (attached)`
        : "No screenshot attached",
    },
    { label: "Submitted At", value: timestamp },
  ];

  return renderBrandedEmail({
    category: "IT Support Ticket",
    greeting: "Hi IT Support Team,",
    leadHtml: `<strong>${escapeHtml(
      params.reporterName
    )}</strong> submitted a support request titled <strong>&ldquo;${escapeHtml(
      params.subject
    )}&rdquo;</strong>.`,
    metaRows,
    messageBox: {
      title: "Reported Issue Details",
      body: params.message,
    },
    closingHtml: `Click <strong>Reply</strong> in your mail client to respond directly to <strong>${escapeHtml(
      params.reporterEmail
    )}</strong>.`,
    footerNote: `Dispatched by Flexicom ERP IT Support Desk • Reference ${params.ticketRef}.`,
    textLines: [
      `IT Support Ticket: ${params.ticketRef}`,
      `Subject: ${params.subject}`,
      `From: ${params.reporterName} <${params.reporterEmail}>`,
      params.userRole ? `Role: ${params.userRole}` : null,
      params.pageUrl ? `Page: ${params.pageUrl}` : null,
      params.ipAddress ? `Client IP: ${params.ipAddress}` : null,
      `Submitted At: ${timestamp}`,
      "",
      "Message:",
      params.message,
    ].filter((line): line is string => line !== null),
  });
}
