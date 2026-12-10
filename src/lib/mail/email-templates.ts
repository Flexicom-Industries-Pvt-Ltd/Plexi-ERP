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
        weekday: "short",
        month: "short",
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
  metaSectionTitle?: string;
  metaRows?: EmailMetaRow[];
  messageBox?: {
    title?: string;
    body: string;
  };
  cta?: {
    label: string;
    url: string;
    hint?: string;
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

function renderMetaCell(row: EmailMetaRow, cellStyle: string, className: string): string {
  const valueStyle = row.mono
    ? "font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:12.5px;font-weight:500;color:#0f172a;word-break:break-word;overflow-wrap:anywhere;"
    : "font-size:13px;font-weight:500;color:#0f172a;word-break:break-word;overflow-wrap:anywhere;";

  return `
    <td class="${className}" valign="top" style="${cellStyle}">
      <div style="margin:0 0 3px;font-size:10px;font-weight:700;letter-spacing:0.07em;text-transform:uppercase;color:#64748b;line-height:1.3;">
        ${escapeHtml(row.label)}
      </div>
      <div style="${valueStyle}line-height:1.45;">
        ${escapeHtml(row.value)}
      </div>
    </td>`;
}

function renderMetaGrid(rows?: EmailMetaRow[], sectionTitle?: string): string {
  if (!rows || rows.length === 0) return "";

  const pairRows: string[] = [];
  for (let i = 0; i < rows.length; i += 2) {
    const left = rows[i];
    const right = rows[i + 1];
    const topBorder = i > 0 ? "border-top:1px solid #e2e8f0;" : "";

    if (right) {
      pairRows.push(`
        <tr>
          ${renderMetaCell(
            left,
            `width:50%;padding:12px 18px;vertical-align:top;${topBorder}`,
            "meta-cell"
          )}
          ${renderMetaCell(
            right,
            `width:50%;padding:12px 18px;vertical-align:top;border-left:1px solid #e2e8f0;${topBorder}`,
            "meta-cell meta-right"
          )}
        </tr>`);
    } else {
      pairRows.push(`
        <tr>
          <td class="meta-cell" colspan="2" valign="top" style="width:100%;padding:12px 18px;vertical-align:top;${topBorder}">
            <div style="margin:0 0 3px;font-size:10px;font-weight:700;letter-spacing:0.07em;text-transform:uppercase;color:#64748b;line-height:1.3;">
              ${escapeHtml(left.label)}
            </div>
            <div style="${
              left.mono
                ? "font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:12.5px;"
                : "font-size:13px;"
            }font-weight:500;color:#0f172a;line-height:1.45;word-break:break-word;overflow-wrap:anywhere;">
              ${escapeHtml(left.value)}
            </div>
          </td>
        </tr>`);
    }
  }

  return `
    <div style="margin:20px 0 0;">
      ${
        sectionTitle
          ? `<div style="margin:0 0 8px;font-size:10.5px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#64748b;">${escapeHtml(
              sectionTitle
            )}</div>`
          : ""
      }
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;border:1px solid #e2e8f0;border-radius:10px;background-color:#f8fafc;border-collapse:separate;border-spacing:0;overflow:hidden;">
        ${pairRows.join("")}
      </table>
    </div>`;
}

export function renderBrandedEmail(spec: BrandedEmailSpec): RenderedEmail {
  const logoAttachment = getInlineLogoAttachment();
  const logoMarkup = logoAttachment
    ? `<img src="cid:${INLINE_LOGO_CID}" width="32" height="32" alt="Flexicom" style="display:block;border-radius:7px;border:1px solid #e2e8f0;" />`
    : `<div style="width:32px;height:32px;border-radius:7px;background:#0284c7;color:#ffffff;font-weight:700;font-size:15px;line-height:32px;text-align:center;">F</div>`;

  const messageBoxHtml = spec.messageBox
    ? `
      <div class="email-msg-box" style="margin:18px 0 0;padding:16px 20px;border-radius:8px;border:1px solid #e2e8f0;border-left:3px solid #0284c7;background-color:#ffffff;">
        ${
          spec.messageBox.title
            ? `<div style="margin:0 0 6px;font-size:10.5px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#64748b;">${escapeHtml(
                spec.messageBox.title
              )}</div>`
            : ""
        }
        <div style="margin:0;font-size:14px;line-height:1.65;color:#0f172a;white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;">${escapeHtml(
          spec.messageBox.body
        )}</div>
      </div>`
    : "";

  const ctaHtml = spec.cta
    ? `
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:20px 0 0;">
        <tr>
          <td>
            <table role="presentation" cellpadding="0" cellspacing="0">
              <tr>
                <td style="border-radius:8px;background-color:#0284c7;">
                  <a href="${escapeHtml(spec.cta.url)}" style="display:inline-block;padding:11px 22px;font-size:14px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px;letter-spacing:-0.01em;">
                    ${escapeHtml(spec.cta.label)}
                  </a>
                </td>
                ${
                  spec.cta.hint
                    ? `<td class="cta-hint" style="padding-left:14px;font-size:12px;color:#64748b;vertical-align:middle;">${escapeHtml(
                        spec.cta.hint
                      )}</td>`
                    : ""
                }
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td style="padding-top:12px;">
            <div style="padding:10px 14px;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;font-size:11.5px;color:#64748b;word-break:break-all;line-height:1.5;">
              Direct link: <a href="${escapeHtml(spec.cta.url)}" style="color:#0284c7;text-decoration:underline;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;">${escapeHtml(
                spec.cta.url
              )}</a>
            </div>
          </td>
        </tr>
      </table>`
    : "";

  const metaHtml = renderMetaGrid(spec.metaRows, spec.metaSectionTitle);

  const closingHtml = spec.closingHtml
    ? `<div style="margin:20px 0 0;padding-top:16px;border-top:1px solid #f1f5f9;font-size:13px;line-height:1.6;color:#475569;">${spec.closingHtml}</div>`
    : "";

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <style type="text/css">
    @media only screen and (max-width:620px) {
      .email-outer { padding: 10px 8px !important; }
      .email-card { border-radius: 10px !important; }
      .email-header { padding: 16px 18px !important; }
      .email-body { padding: 22px 18px 20px !important; }
      .email-footer { padding: 14px 18px !important; }
      .email-h1 { font-size: 20px !important; }
      .meta-cell {
        display: block !important;
        width: 100% !important;
        box-sizing: border-box !important;
        border-left: none !important;
        padding: 10px 14px !important;
      }
      .meta-right { border-top: 1px solid #e2e8f0 !important; }
      .cta-hint { display: none !important; }
      .footer-cell { display: block !important; width: 100% !important; text-align: left !important; }
      .footer-right { padding-top: 6px !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Inter','Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;color:#0f172a;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="email-outer" style="background-color:#f8fafc;padding:20px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="email-card" style="max-width:740px;width:100%;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
          <!-- Crisp Top Hairline Accent -->
          <tr>
            <td style="height:3px;background-color:#0284c7;font-size:0;line-height:0;">&nbsp;</td>
          </tr>

          <!-- Minimalist Enterprise Header -->
          <tr>
            <td class="email-header" style="padding:18px 32px;border-bottom:1px solid #e2e8f0;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td style="vertical-align:middle;">
                    <table role="presentation" cellpadding="0" cellspacing="0">
                      <tr>
                        <td style="vertical-align:middle;padding-right:11px;">
                          ${logoMarkup}
                        </td>
                        <td style="vertical-align:middle;">
                          <div style="font-size:15px;font-weight:700;color:#0f172a;letter-spacing:-0.015em;line-height:1.2;">Flexicom ERP</div>
                          <div style="font-size:11px;color:#64748b;line-height:1.25;">Central Manufacturing System</div>
                        </td>
                      </tr>
                    </table>
                  </td>
                  <td align="right" style="vertical-align:middle;">
                    <span style="display:inline-block;padding:5px 11px;border-radius:999px;border:1px solid #e2e8f0;background-color:#f8fafc;color:#334155;font-size:10px;font-weight:700;letter-spacing:0.07em;text-transform:uppercase;">
                      <span style="display:inline-block;width:6px;height:6px;border-radius:999px;background-color:#0284c7;margin-right:6px;vertical-align:middle;"></span>${escapeHtml(
                        spec.category
                      )}
                    </span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Main Executive Content (Above-the-fold Priority Order) -->
          <tr>
            <td class="email-body" style="padding:26px 32px 26px;">
              <h1 class="email-h1" style="margin:0 0 10px;font-size:22px;font-weight:700;color:#0f172a;letter-spacing:-0.025em;line-height:1.25;">
                ${escapeHtml(spec.greeting)}
              </h1>
              <p style="margin:0;font-size:14.5px;line-height:1.6;color:#334155;">
                ${spec.leadHtml}
              </p>
              ${ctaHtml}
              ${messageBoxHtml}
              ${metaHtml}
              ${closingHtml}
            </td>
          </tr>

          <!-- Split Enterprise Footer -->
          <tr>
            <td class="email-footer" style="padding:16px 32px;background-color:#f8fafc;border-top:1px solid #e2e8f0;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td class="footer-cell" style="vertical-align:top;">
                    <div style="font-size:12px;font-weight:600;color:#334155;line-height:1.4;">
                      Flexicom Industries Pvt. Ltd.
                    </div>
                    <div style="margin-top:2px;font-size:11px;color:#64748b;line-height:1.45;">
                      ${escapeHtml(spec.footerNote)}
                    </div>
                  </td>
                  <td class="footer-cell footer-right" align="right" style="vertical-align:top;font-size:11px;color:#94a3b8;white-space:nowrap;">
                    Central ERP &bull; Automated Dispatch
                  </td>
                </tr>
              </table>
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
    leadHtml: `Your outgoing mail configuration for <strong>Flexicom ERP</strong> passed SMTP verification and delivered this diagnostic message.`,
    metaSectionTitle: "Relay Configuration",
    metaRows: [
      { label: "Mail Server", value: `${params.host}:${params.port}`, mono: true },
      { label: "Encryption", value: params.secure ? "SSL / TLS (Implicit)" : "STARTTLS" },
      { label: "Sender Identity", value: params.senderEmail },
      { label: "Verified At", value: timestamp },
    ],
    closingHtml:
      "Password reset links and IT Support desk dispatches are active and ready using these credentials.",
    footerNote: "Automated diagnostic check from Organization Settings → Email & SMTP.",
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
    leadHtml: `We received a password reset request for the Flexicom ERP account associated with <strong style="color:#0284c7;">${escapeHtml(
      params.recipientEmail
    )}</strong>.`,
    cta: {
      label: "Reset My Password",
      url: params.resetUrl,
      hint: "Valid for 15 minutes • Single-use",
    },
    metaSectionTitle: "Security Context",
    metaRows: [
      { label: "Account", value: params.recipientEmail },
      { label: "Link Validity", value: "15 minutes (single-use)" },
      ...(params.ipAddress
        ? [{ label: "Requested IP", value: params.ipAddress, mono: true }]
        : []),
      { label: "Timestamp", value: timestamp },
    ],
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
    { label: "Submitted At", value: timestamp },
    { label: "Reporter", value: `${params.reporterName} (${params.reporterEmail})` },
    { label: "Role", value: params.userRole || "Standard User" },
    ...(params.pageUrl ? [{ label: "Screen / Route", value: params.pageUrl, mono: true }] : []),
    ...(params.ipAddress ? [{ label: "Client IP", value: params.ipAddress, mono: true }] : []),
    {
      label: "Attachment",
      value: params.attachmentFilename
        ? `${params.attachmentFilename} (attached)`
        : "No screenshot attached",
    },
  ];

  return renderBrandedEmail({
    category: "IT Support Ticket",
    greeting: "Hi IT Support Team,",
    leadHtml: `<strong>${escapeHtml(
      params.reporterName
    )}</strong> submitted a support request titled <strong>&ldquo;${escapeHtml(
      params.subject
    )}&rdquo;</strong>.`,
    messageBox: {
      title: "Reported Issue Details",
      body: params.message,
    },
    metaSectionTitle: "Ticket Telemetry",
    metaRows,
    closingHtml: `Reply directly to this email to respond to <strong>${escapeHtml(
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
