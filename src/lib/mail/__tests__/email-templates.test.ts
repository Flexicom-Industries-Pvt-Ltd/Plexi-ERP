import { describe, expect, it } from "vitest";
import {
  INLINE_LOGO_CID,
  buildPasswordResetEmail,
  buildSmtpTestEmail,
  buildSupportTicketEmail,
  escapeHtml,
  formatIstTimestamp,
  getInlineLogoAttachment,
} from "../email-templates";

describe("email-templates", () => {
  it("escapes HTML special characters against XSS", () => {
    expect(escapeHtml(`<script>alert("x&y'z")</script>`)).toBe(
      "&lt;script&gt;alert(&quot;x&amp;y&#39;z&quot;)&lt;/script&gt;"
    );
  });

  it("formats timestamps in IST", () => {
    const out = formatIstTimestamp(new Date("2026-12-10T07:45:00Z"));
    expect(out).toContain("IST");
    expect(out).toContain("2026");
  });

  it("loads compact inline logo CID attachment from public/icon-192x192.png", () => {
    const logo = getInlineLogoAttachment();
    expect(logo).not.toBeNull();
    expect(logo?.cid).toBe(INLINE_LOGO_CID);
    expect(logo?.contentDisposition).toBe("inline");
    expect(logo?.contentType).toBe("image/png");
    expect(logo!.content.byteLength).toBeLessThan(30_000);
  });

  it("builds branded SMTP diagnostic test email with CID logo", () => {
    const res = buildSmtpTestEmail({
      host: "smtp.zoho.in",
      port: 465,
      secure: true,
      senderEmail: "tech@plascom.in",
    });

    expect(res.html).toContain(`src="cid:${INLINE_LOGO_CID}"`);
    expect(res.html).toContain("Hi Administrator,");
    expect(res.html).toContain("smtp.zoho.in:465");
    expect(res.html).toContain("tech@plascom.in");
    expect(res.html).toContain("Flexicom Industries Pvt. Ltd.");
    expect(res.text).toContain("smtp.zoho.in:465");
    expect(res.inlineAttachments.length).toBe(1);
  });

  it("builds branded password reset email with above-the-fold CTA and desktop grid", () => {
    const res = buildPasswordResetEmail({
      recipientName: "Debsmit Ghosh",
      recipientEmail: "debsmit@plascom.in",
      resetUrl: "https://erp.flexicom.com/auth/reset-password?token=abcdef1234",
      ipAddress: "103.10.1.2",
    });

    expect(res.html).toContain("max-width:740px");
    expect(res.html).toContain("@media only screen and (max-width:620px)");
    expect(res.html).toContain("Hi Debsmit Ghosh,");
    expect(res.html).toContain("Reset My Password");
    expect(res.html).toContain("103.10.1.2");
    expect(res.html).toContain("https://erp.flexicom.com/auth/reset-password?token=abcdef1234");
    expect(res.html.indexOf("Reset My Password")).toBeLessThan(res.html.indexOf("Security Context"));
    expect(res.text).toContain("Open this single-use link within 15 minutes: https://erp.flexicom.com/auth/reset-password?token=abcdef1234");
  });

  it("builds branded IT support ticket email with above-the-fold message, 2-col grid, and XSS safety", () => {
    const res = buildSupportTicketEmail({
      ticketRef: "SUP-20261210-ABCD",
      reporterName: `Ramesh <img src=x onerror=alert(1)>`,
      reporterEmail: "ramesh@plascom.in",
      userRole: "OPERATOR",
      pageUrl: "/dashboard/tape-plant",
      ipAddress: "192.168.1.50",
      subject: `<b>Broken Print</b>`,
      message: `Line 1\n<script>steal()</script>`,
      attachmentFilename: "screenshot.png",
    });

    expect(res.html).toContain("Hi IT Support Team,");
    expect(res.html).toContain("SUP-20261210-ABCD");
    expect(res.html).toContain('class="meta-cell meta-right"');
    expect(res.html).toContain('colspan="2"');
    expect(res.html).toContain("screenshot.png (attached)");
    expect(res.html.indexOf("Reported Issue Details")).toBeLessThan(res.html.indexOf("Ticket Telemetry"));
    expect(res.html).not.toContain("<script>");
    expect(res.html).not.toContain("<img src=x");
    expect(res.html).toContain("&lt;script&gt;steal()&lt;/script&gt;");
    expect(res.text).toContain("IT Support Ticket: SUP-20261210-ABCD");
  });
});
