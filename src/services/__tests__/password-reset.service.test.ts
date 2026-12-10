import { createHash } from "crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../../../test/prisma-mock";
import { PasswordResetService } from "../password-reset.service";
import { MailService } from "../mail.service";
import { ApiError } from "@/lib/exceptions";
import { invalidateAuthUserCache } from "@/lib/auth-user-cache";

vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/logging", () => ({ logEvent: vi.fn().mockResolvedValue("corr-1") }));
vi.mock("@/lib/auth-user-cache", () => ({ invalidateAuthUserCache: vi.fn() }));

describe("PasswordResetService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("issues SHA-256 single-use VerificationToken and sends reset email when SMTP is active", async () => {
    vi.spyOn(MailService, "getSupportContact").mockResolvedValue({
      smtpEnabled: true,
      supportEmail: "it@flexicom.com",
      supportPhone: "+91 9999900000",
    });
    const sendSpy = vi
      .spyOn(MailService, "sendMail")
      .mockResolvedValue({ ok: true, messageId: "msg-1" });

    db.user.findUnique.mockResolvedValue({
      id: "usr-1",
      email: "supervisor@flexicom.com",
      name: "Anil Kumar",
      isActive: true,
    } as any);
    db.verificationToken.deleteMany.mockResolvedValue({ count: 0 } as any);
    db.verificationToken.create.mockResolvedValue({} as any);

    const res = await PasswordResetService.requestReset({
      email: "Supervisor@Flexicom.com",
      originUrl: "https://erp.flexicom.com",
      ip: "1.2.3.4",
    });

    expect(res.mode).toBe("email");
    expect(sendSpy).toHaveBeenCalledTimes(1);
    const mailArgs = sendSpy.mock.calls[0][0];
    expect(mailArgs.to).toBe("supervisor@flexicom.com");

    const tokenMatch = mailArgs.text.match(/token=([a-f0-9]+)/);
    expect(tokenMatch?.[1]).toHaveLength(64);

    const expectedHash = createHash("sha256").update(tokenMatch![1], "utf8").digest("hex");
    expect(db.verificationToken.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        identifier: "pwdreset:supervisor@flexicom.com",
        token: expectedHash,
      }),
    });
  });

  it("cleans up token and throws 502 business error if SMTP fails to deliver reset link", async () => {
    vi.spyOn(MailService, "getSupportContact").mockResolvedValue({
      smtpEnabled: true,
      supportEmail: "it@flexicom.com",
      supportPhone: "",
    });
    vi.spyOn(MailService, "sendMail").mockRejectedValue(
      new ApiError("SMTP authentication failed.", 502, "SMTP_DELIVERY_FAILED")
    );

    db.user.findUnique.mockResolvedValue({
      id: "usr-1",
      email: "supervisor@flexicom.com",
      name: "Anil Kumar",
      isActive: true,
    } as any);
    db.verificationToken.deleteMany.mockResolvedValue({ count: 1 } as any);
    db.verificationToken.create.mockResolvedValue({} as any);

    await expect(
      PasswordResetService.requestReset({
        email: "supervisor@flexicom.com",
        originUrl: "https://erp.flexicom.com",
      })
    ).rejects.toMatchObject({
      statusCode: 502,
      code: "SMTP_DELIVERY_FAILED",
    });

    expect(db.verificationToken.deleteMany).toHaveBeenCalledTimes(2);
  });

  it("returns honest unconfigured-SMTP message without leaking unknown accounts", async () => {
    vi.spyOn(MailService, "getSupportContact").mockResolvedValue({
      smtpEnabled: false,
      supportEmail: "it@flexicom.com",
      supportPhone: "Ext 101",
    });

    db.user.findUnique.mockResolvedValue(null);

    const res = await PasswordResetService.requestReset({
      email: "nobody@flexicom.com",
      originUrl: "https://erp.flexicom.com",
    });

    expect(res).toEqual({
      mode: "admin",
      supportEmail: "it@flexicom.com",
      supportPhone: "Ext 101",
      message:
        "Self-service email reset is unavailable because SMTP is not configured. Contact IT Support below to issue a temporary password.",
    });
    expect(db.verificationToken.create).not.toHaveBeenCalled();
  });

  it("updates bcrypt password, deletes token atomically, and invalidates auth cache on confirmReset", async () => {
    const rawToken = "a".repeat(64);
    const tokenHash = createHash("sha256").update(rawToken, "utf8").digest("hex");

    db.verificationToken.findUnique.mockResolvedValue({
      identifier: "pwdreset:admin@flexicom.com",
      token: tokenHash,
      expires: new Date(Date.now() + 60_000),
    } as any);
    db.user.findUnique.mockResolvedValue({
      id: "usr-admin",
      email: "admin@flexicom.com",
      isActive: true,
    } as any);
    db.user.update.mockResolvedValue({} as any);
    db.verificationToken.deleteMany.mockResolvedValue({ count: 1 } as any);

    const res = await PasswordResetService.confirmReset({
      rawToken,
      newPassword: "NewStrongPassword#99",
    });

    expect(res).toEqual({ ok: true });
    expect(db.user.update).toHaveBeenCalledWith({
      where: { id: "usr-admin" },
      data: { password: expect.stringMatching(/^\$2[aby]\$/) },
    });
    expect(db.verificationToken.deleteMany).toHaveBeenCalledWith({
      where: { identifier: "pwdreset:admin@flexicom.com" },
    });
    expect(invalidateAuthUserCache).toHaveBeenCalledWith("usr-admin");
  });

  it("rejects expired or invalid reset tokens", async () => {
    db.verificationToken.findUnique.mockResolvedValue({
      identifier: "pwdreset:admin@flexicom.com",
      token: "hash",
      expires: new Date(Date.now() - 10_000),
    } as any);

    const res = await PasswordResetService.confirmReset({
      rawToken: "b".repeat(64),
      newPassword: "NewStrongPassword#99",
    });

    expect(res.ok).toBe(false);
    expect(db.user.update).not.toHaveBeenCalled();
  });
});
