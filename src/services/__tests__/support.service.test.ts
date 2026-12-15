import { beforeEach, describe, expect, it, vi } from "vitest";
import { detectSafeImageType, SupportService } from "../support.service";
import { MailService } from "../mail.service";
import { ApiError } from "@/lib/exceptions";
import { logEvent } from "@/lib/logging";

vi.mock("@/lib/logging", () => ({
  logEvent: vi.fn().mockResolvedValue("corr-sup-1"),
}));

describe("detectSafeImageType", () => {
  it("recognizes valid PNG, JPEG, and WebP headers", () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 1]);
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
    const webp = Buffer.concat([
      Buffer.from("RIFF", "ascii"),
      Buffer.from([0, 0, 0, 0]),
      Buffer.from("WEBP", "ascii"),
    ]);

    expect(detectSafeImageType(png)).toEqual({ ext: "png", mime: "image/png" });
    expect(detectSafeImageType(jpg)).toEqual({ ext: "jpg", mime: "image/jpeg" });
    expect(detectSafeImageType(webp)).toEqual({ ext: "webp", mime: "image/webp" });
  });

  it("rejects non-image payloads even if disguised", () => {
    const fakeHtml = Buffer.from("<script>alert(1)</script>", "utf8");
    const shortBuf = Buffer.from([0xff, 0xd8, 0xff]);
    expect(detectSafeImageType(fakeHtml)).toBeNull();
    expect(detectSafeImageType(shortBuf)).toBeNull();
  });
});

describe("SupportService.submitTicket", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.SUPPORT_PORTAL_URL;
    delete process.env.SUPPORT_PORTAL_API_KEY;
  });

  it("sends email via system SMTP with Reply-To set to reporting user and attaches screenshot", async () => {
    vi.spyOn(MailService, "getRuntimeConfig").mockResolvedValue({
      enabled: true,
      host: "smtp.zoho.in",
      port: 465,
      secure: true,
      user: "noreply@flexicom.com",
      pass: "secret",
      fromName: "Flexicom ERP",
      fromEmail: "noreply@flexicom.com",
      supportEmail: "it-team@flexicom.com",
      supportPhone: "Ext 101",
    });

    const sendSpy = vi
      .spyOn(MailService, "sendMail")
      .mockResolvedValue({ ok: true, messageId: "msg-99" });

    const pngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    const res = await SupportService.submitTicket({
      reporterName: "Ramesh Operator",
      reporterEmail: "Ramesh@gmail.com",
      subject: "Gate weighbridge slip not loading",
      message: "Attached screenshot of error on Gate Entry screen.",
      pageUrl: "/dashboard/gate/ge-1",
      userId: "usr-10",
      userRole: "GATE_GUARD",
      attachment: {
        filename: "error.png",
        content: pngBuf,
        contentType: "image/png",
      },
    });

    expect(res.ticketRef).toMatch(/^SUP-[A-F0-9]{8}$/);
    expect(res.deliveredByEmail).toBe(true);
    expect(res.recipientEmail).toBe("it-team@flexicom.com");

    expect(sendSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "it-team@flexicom.com",
        replyTo: '"Ramesh Operator" <ramesh@gmail.com>',
        attachments: [
          expect.objectContaining({
            filename: "error.png",
            contentType: "image/png",
          }),
        ],
      })
    );
    expect(logEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        module: "SUPPORT",
        action: "IT_SUPPORT_TICKET_SENT",
      })
    );
  });

  it("throws 422 SMTP_NOT_CONFIGURED business error when SMTP is not configured", async () => {
    vi.spyOn(MailService, "getRuntimeConfig").mockResolvedValue({
      enabled: false,
      host: "",
      port: 587,
      secure: false,
      user: "",
      pass: "",
      fromName: "Flexicom ERP",
      fromEmail: "",
      supportEmail: "it@flexicom.com",
      supportPhone: "+91 9800000000",
    });

    await expect(
      SupportService.submitTicket({
        reporterName: "Guard",
        reporterEmail: "guard@flexicom.com",
        subject: "Cannot login",
        message: "Password reset needed on gate desktop.",
      })
    ).rejects.toMatchObject({
      statusCode: 422,
      code: "SMTP_NOT_CONFIGURED",
    });

    expect(logEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        module: "SUPPORT",
        action: "IT_SUPPORT_TICKET_REJECTED_NO_SMTP",
      })
    );
  });

  it("throws 422 SUPPORT_EMAIL_NOT_CONFIGURED business error when IT Support recipient is blank", async () => {
    vi.spyOn(MailService, "getRuntimeConfig").mockResolvedValue({
      enabled: true,
      host: "smtp.zoho.in",
      port: 465,
      secure: true,
      user: "noreply@flexicom.com",
      pass: "secret",
      fromName: "Flexicom ERP",
      fromEmail: "noreply@flexicom.com",
      supportEmail: "",
      supportPhone: "",
    });

    await expect(
      SupportService.submitTicket({
        reporterName: "Guard",
        reporterEmail: "guard@flexicom.com",
        subject: "Cannot login",
        message: "Password reset needed on gate desktop.",
      })
    ).rejects.toMatchObject({
      statusCode: 422,
      code: "SUPPORT_EMAIL_NOT_CONFIGURED",
    });
  });

  it("propagates 502 SMTP_DELIVERY_FAILED when transport rejects email", async () => {
    vi.spyOn(MailService, "getRuntimeConfig").mockResolvedValue({
      enabled: true,
      host: "smtp.zoho.in",
      port: 465,
      secure: true,
      user: "noreply@flexicom.com",
      pass: "bad-pass",
      fromName: "Flexicom ERP",
      fromEmail: "noreply@flexicom.com",
      supportEmail: "it@flexicom.com",
      supportPhone: "",
    });

    vi.spyOn(MailService, "sendMail").mockRejectedValue(
      new ApiError("SMTP authentication failed.", 502, "SMTP_DELIVERY_FAILED")
    );

    await expect(
      SupportService.submitTicket({
        reporterName: "Guard",
        reporterEmail: "guard@flexicom.com",
        subject: "Cannot login",
        message: "Password reset needed on gate desktop.",
      })
    ).rejects.toMatchObject({
      statusCode: 502,
      code: "SMTP_DELIVERY_FAILED",
    });

    expect(logEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        module: "SUPPORT",
        severity: "ERROR",
        action: "IT_SUPPORT_TICKET_DELIVERY_FAILED",
      })
    );
  });

  it("forwards ticket and screenshot to standalone Support Portal when env is configured", async () => {
    process.env.SUPPORT_PORTAL_URL = "http://127.0.0.1:3001";
    process.env.SUPPORT_PORTAL_API_KEY = "fxs_plexi_testkey123";

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          data: {
            ticketRef: "SUP-2026-0007",
            trackingUrl: "http://127.0.0.1:3001/track/SUP-2026-0007?t=abc",
            deliveredByEmail: true,
            recipientEmail: "it@flexicom.com",
            supportPhone: "Ext 101",
          },
        }),
        { status: 201, headers: { "Content-Type": "application/json" } }
      )
    );

    const pngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    const res = await SupportService.submitTicket({
      reporterName: "Line Supervisor",
      reporterEmail: "sup@flexicom.com",
      subject: "Convertex export blank",
      message: "Excel export gives blank sheet on Convertex-1.",
      pageUrl: "/dashboard/production/convertex",
      attachment: {
        filename: "err.png",
        content: pngBuf,
        contentType: "image/png",
      },
    });

    expect(res.ticketRef).toBe("SUP-2026-0007");
    expect(res.portalPersisted).toBe(true);
    expect(res.trackingUrl).toBe("http://127.0.0.1:3001/track/SUP-2026-0007?t=abc");
    expect(fetchSpy).toHaveBeenCalledWith(
      "http://127.0.0.1:3001/api/v1/ingest/tickets",
      expect.objectContaining({
        method: "POST",
        headers: { "x-app-key": "fxs_plexi_testkey123" },
      })
    );
    fetchSpy.mockRestore();
  });
});
