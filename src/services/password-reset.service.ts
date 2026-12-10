import { createHash, randomBytes } from "crypto";
import bcrypt from "bcryptjs";
import { db } from "@/lib/db";
import { ApiError } from "@/lib/exceptions";
import { logEvent } from "@/lib/logging";
import { invalidateAuthUserCache } from "@/lib/auth-user-cache";
import { MailService } from "@/services/mail.service";

const TOKEN_PREFIX = "pwdreset:";
const TOKEN_TTL_MS = 15 * 60 * 1000;

function hashToken(rawToken: string): string {
  return createHash("sha256").update(rawToken, "utf8").digest("hex");
}

function makeIdentifier(email: string): string {
  return `${TOKEN_PREFIX}${email.trim().toLowerCase()}`;
}

function escapeHtml(val: string): string {
  return val
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!local || !domain) return "***";
  const prefix = local.slice(0, Math.min(2, local.length));
  return `${prefix}***@${domain}`;
}

export class PasswordResetService {
  /**
   * Hybrid forgot-password handler:
   * - Sends a 15-minute SHA-256 single-use link when SMTP is active in Settings.
   * - Always logs a SECURITY audit notice (without leaking whether the email exists)
   *   and returns IT Support contact metadata so floor users are never locked out.
   */
  static async requestReset(params: {
    email: string;
    originUrl: string;
    ip?: string | null;
    userAgent?: string | null;
  }): Promise<{
    mode: "email" | "admin";
    supportEmail: string;
    supportPhone: string;
    message: string;
  }> {
    const normalizedEmail = params.email.trim().toLowerCase();
    const support = await MailService.getSupportContact();

    const user = await db.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true, email: true, name: true, isActive: true },
    });

    if (user && user.isActive && user.email && support.smtpEnabled) {
      const targetEmail = user.email;
      const rawToken = randomBytes(32).toString("hex");
      const tokenHash = hashToken(rawToken);
      const identifier = makeIdentifier(targetEmail);
      const expires = new Date(Date.now() + TOKEN_TTL_MS);

      await db.$transaction(async (tx) => {
        await tx.verificationToken.deleteMany({ where: { identifier } });
        await tx.verificationToken.create({
          data: { identifier, token: tokenHash, expires },
        });
      });

      const base = params.originUrl.replace(/\/+$/, "");
      const resetUrl = `${base}/auth/reset-password?token=${encodeURIComponent(rawToken)}`;

      try {
        await MailService.sendMail({
          to: targetEmail,
          subject: "Reset your Flexicom ERP password",
          text: [
            `Hello ${user.name || "Team Member"},`,
            "",
            "A password reset was requested for your Flexicom ERP account.",
            `Open this single-use link within 15 minutes: ${resetUrl}`,
            "",
            "If you did not request this, ignore this email and contact your System Administrator.",
          ].join("\n"),
          html: `
            <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 520px; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px; color: #0f172a;">
              <h2 style="margin: 0 0 8px; font-size: 18px;">Reset your Flexicom ERP password</h2>
              <p style="margin: 0 0 16px; font-size: 14px; color: #475569; line-height: 1.5;">
                Hello ${escapeHtml(user.name || "Team Member")}, a password reset was requested for your account. This link expires in <strong>15 minutes</strong> and can be used once.
              </p>
              <a href="${escapeHtml(resetUrl)}" style="display: inline-block; background: #0f172a; color: #ffffff; text-decoration: none; padding: 10px 18px; border-radius: 8px; font-size: 14px; font-weight: 600;">
                Reset Password
              </a>
              <p style="margin: 18px 0 0; font-size: 12px; color: #64748b; word-break: break-all;">
                Or copy this link: ${escapeHtml(resetUrl)}
              </p>
            </div>
          `,
        });

        await logEvent({
          userId: user.id,
          module: "AUTH",
          severity: "SECURITY",
          action: "PASSWORD_RESET_EMAIL_SENT",
          payload: { email: normalizedEmail, delivery: "smtp" },
          ip: params.ip,
          userAgent: params.userAgent,
        }).catch(() => {});
      } catch (err) {
        await db.verificationToken.deleteMany({ where: { identifier } }).catch(() => {});
        await logEvent({
          userId: user.id,
          module: "AUTH",
          severity: "ERROR",
          action: "PASSWORD_RESET_EMAIL_FAILED",
          payload: {
            email: normalizedEmail,
            error: err instanceof Error ? err.message : "SMTP send failed",
          },
          ip: params.ip,
          userAgent: params.userAgent,
        }).catch(() => {});

        if (err instanceof ApiError) throw err;
        throw new ApiError(
          "Could not send password reset email right now. Please contact IT Administration.",
          502,
          "SMTP_DELIVERY_FAILED"
        );
      }
    } else {
      await logEvent({
        userId: user?.id,
        module: "AUTH",
        severity: user ? "WARN" : "SECURITY",
        action: user
          ? "PASSWORD_RESET_REQUESTED_ADMIN"
          : "PASSWORD_RESET_UNKNOWN_EMAIL",
        payload: { email: normalizedEmail },
        ip: params.ip,
        userAgent: params.userAgent,
      }).catch(() => {});
    }

    if (support.smtpEnabled) {
      return {
        mode: "email",
        supportEmail: support.supportEmail,
        supportPhone: support.supportPhone,
        message:
          "If an active account matches that email, a single-use reset link has been sent (valid for 15 minutes).",
      };
    }

    return {
      mode: "admin",
      supportEmail: support.supportEmail,
      supportPhone: support.supportPhone,
      message:
        "Self-service email reset is unavailable because SMTP is not configured. Contact IT Support below to issue a temporary password.",
    };
  }

  static async validateToken(
    rawToken: string
  ): Promise<{ valid: boolean; maskedEmail?: string }> {
    const trimmed = rawToken.trim();
    if (trimmed.length < 32) return { valid: false };

    const record = await db.verificationToken.findUnique({
      where: { token: hashToken(trimmed) },
      select: { identifier: true, expires: true },
    });

    if (
      !record ||
      !record.identifier.startsWith(TOKEN_PREFIX) ||
      record.expires <= new Date()
    ) {
      return { valid: false };
    }

    const email = record.identifier.slice(TOKEN_PREFIX.length);
    return { valid: true, maskedEmail: maskEmail(email) };
  }

  static async confirmReset(params: {
    rawToken: string;
    newPassword: string;
    ip?: string | null;
    userAgent?: string | null;
  }): Promise<{ ok: true } | { ok: false; error: string }> {
    const trimmed = params.rawToken.trim();
    if (trimmed.length < 32) {
      return { ok: false, error: "Invalid or expired reset link." };
    }
    if (params.newPassword.length < 8) {
      return { ok: false, error: "Password must be at least 8 characters long." };
    }

    const tokenHash = hashToken(trimmed);
    const record = await db.verificationToken.findUnique({
      where: { token: tokenHash },
    });

    if (
      !record ||
      !record.identifier.startsWith(TOKEN_PREFIX) ||
      record.expires <= new Date()
    ) {
      return { ok: false, error: "This reset link is invalid or has expired." };
    }

    const email = record.identifier.slice(TOKEN_PREFIX.length);
    const user = await db.user.findUnique({
      where: { email },
      select: { id: true, email: true, isActive: true },
    });

    if (!user || !user.isActive) {
      return { ok: false, error: "Account is not active or could not be found." };
    }

    const hashedPassword = await bcrypt.hash(params.newPassword, 10);

    await db.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { password: hashedPassword },
      });
      await tx.verificationToken.deleteMany({
        where: { identifier: record.identifier },
      });
    });

    invalidateAuthUserCache(user.id);

    await logEvent({
      userId: user.id,
      module: "AUTH",
      severity: "SECURITY",
      action: "PASSWORD_RESET_COMPLETED",
      payload: { email: user.email },
      ip: params.ip,
      userAgent: params.userAgent,
    }).catch(() => {});

    return { ok: true };
  }
}
