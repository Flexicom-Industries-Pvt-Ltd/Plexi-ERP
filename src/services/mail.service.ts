import nodemailer from "nodemailer";
import { z } from "zod";
import { db } from "@/lib/db";
import cache from "@/lib/cache";
import { ApiError } from "@/lib/exceptions";
import { decryptSecret, encryptSecret } from "@/lib/crypto/secret-box";
import {
  INLINE_LOGO_CID,
  buildSmtpTestEmail,
  getInlineLogoAttachment,
} from "@/lib/mail/email-templates";

export const SMTP_KEYS = {
  ENABLED: "SMTP_ENABLED",
  HOST: "SMTP_HOST",
  PORT: "SMTP_PORT",
  SECURE: "SMTP_SECURE",
  USER: "SMTP_USER",
  PASS: "SMTP_PASS",
  FROM_NAME: "SMTP_FROM_NAME",
  FROM_EMAIL: "SMTP_FROM_EMAIL",
  SUPPORT_EMAIL: "IT_SUPPORT_EMAIL",
  SUPPORT_PHONE: "IT_SUPPORT_PHONE",
} as const;

const CACHE_RUNTIME_KEY = "settings:smtp:runtime";
const CACHE_SUPPORT_KEY = "settings:smtp:support";

export interface SmtpRuntimeConfig {
  enabled: boolean;
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  fromName: string;
  fromEmail: string;
  supportEmail: string;
  supportPhone: string;
}

export interface SmtpPublicSettings {
  enabled: boolean;
  host: string;
  port: number;
  secure: boolean;
  user: string;
  hasPassword: boolean;
  fromName: string;
  fromEmail: string;
  supportEmail: string;
  supportPhone: string;
}

export interface PublicSupportInfo {
  smtpEnabled: boolean;
  supportEmail: string;
  supportPhone: string;
}

export const SmtpSettingsSchema = z
  .object({
    enabled: z.boolean(),
    host: z.string().trim().max(255),
    port: z.number().int().min(1).max(65535),
    secure: z.boolean(),
    user: z.string().trim().max(255),
    pass: z.string().max(512).optional(),
    clearPassword: z.boolean().optional(),
    fromName: z.string().trim().max(120),
    fromEmail: z.string().trim().max(255),
    supportEmail: z.string().trim().max(255).optional(),
    supportPhone: z.string().trim().max(64).optional(),
  })
  .superRefine((val, ctx) => {
    if (!val.enabled) return;
    if (!val.host) {
      ctx.addIssue({
        code: "custom",
        path: ["host"],
        message: "SMTP Host is required when enabling outgoing mail.",
      });
    }
    if (!val.user) {
      ctx.addIssue({
        code: "custom",
        path: ["user"],
        message: "SMTP Username is required when enabling outgoing mail.",
      });
    }
    if (!val.fromEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val.fromEmail)) {
      ctx.addIssue({
        code: "custom",
        path: ["fromEmail"],
        message: "A valid From Email address is required when enabling outgoing mail.",
      });
    }
  });

export const SupportSettingsSchema = z.object({
  supportEmail: z
    .string()
    .trim()
    .max(255)
    .refine((v) => v === "" || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), {
      message: "Enter a valid IT support email address.",
    }),
  supportPhone: z.string().trim().max(64),
});

export type SmtpSettingsInput = z.infer<typeof SmtpSettingsSchema>;
export type SupportSettingsInput = z.infer<typeof SupportSettingsSchema>;

export interface MailAttachment {
  filename: string;
  content: Buffer;
  contentType?: string;
  cid?: string;
  contentDisposition?: "inline" | "attachment";
}

function buildNodemailerAttachments(
  html: string,
  customAttachments?: MailAttachment[]
): MailAttachment[] | undefined {
  const list: MailAttachment[] = customAttachments ? [...customAttachments] : [];
  const needsInlineLogo =
    html.includes(INLINE_LOGO_CID) && !list.some((a) => a.cid === INLINE_LOGO_CID);

  if (needsInlineLogo) {
    const logo = getInlineLogoAttachment();
    if (logo) list.push(logo);
  }

  return list.length > 0 ? list : undefined;
}

const KEY_DESCRIPTIONS: Record<string, string> = {
  [SMTP_KEYS.ENABLED]: "Enable outgoing SMTP emails (Forgot Password / alerts)",
  [SMTP_KEYS.HOST]: "SMTP Server Hostname (e.g. smtp.hostinger.com)",
  [SMTP_KEYS.PORT]: "SMTP Port (465 for SSL, 587 for STARTTLS)",
  [SMTP_KEYS.SECURE]: "Use implicit TLS/SSL on port 465",
  [SMTP_KEYS.USER]: "SMTP Login Username / Email",
  [SMTP_KEYS.PASS]: "Encrypted SMTP Password / App Password",
  [SMTP_KEYS.FROM_NAME]: "Display Name for outgoing system emails",
  [SMTP_KEYS.FROM_EMAIL]: "Sender Email Address for outgoing mail",
  [SMTP_KEYS.SUPPORT_EMAIL]: "IT / Admin Support Contact Email shown on Login",
  [SMTP_KEYS.SUPPORT_PHONE]: "IT / Admin Support Phone Extension shown on Login",
};

function classifySmtpError(err: unknown, host: string, port: number): string {
  const raw = err instanceof Error ? err.message : String(err || "");
  const code = (err as { code?: string; responseCode?: number } | null)?.code || "";
  const respCode = (err as { responseCode?: number } | null)?.responseCode;

  if (code === "EAUTH" || respCode === 535 || /invalid login|authentication failed|535/i.test(raw)) {
    return "SMTP authentication failed. Check SMTP Username and App Password in Organization Settings → Email & SMTP.";
  }
  if (respCode === 550 || respCode === 553 || /sender|relay|550|553/i.test(raw)) {
    return "Mail server rejected the sender address. Ensure From Email matches your authenticated SMTP account.";
  }
  if (
    code === "ENOTFOUND" ||
    code === "ECONNECTION" ||
    code === "ECONNREFUSED" ||
    code === "ETIMEDOUT" ||
    code === "ESOCKET" ||
    /timed?out|ECONNREFUSED|ENOTFOUND/i.test(raw)
  ) {
    return `Could not reach mail server (${host}:${port}). Verify SMTP Host, Port, and SSL/TLS setting.`;
  }
  return raw || "Mail server rejected the request. Check SMTP configuration.";
}

function createSmtpTransport(cfg: SmtpRuntimeConfig) {
  return nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: {
      user: cfg.user,
      pass: cfg.pass,
    },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
}

async function upsertConfigPairs(
  pairs: Array<[string, string]>,
  updatedByUserId?: string
): Promise<void> {
  await db.$transaction(async (tx) => {
    for (const [key, value] of pairs) {
      await tx.configParameter.upsert({
        where: { key },
        update: {
          value,
          isSystem: true,
          updatedBy: updatedByUserId || null,
        },
        create: {
          key,
          value,
          description: KEY_DESCRIPTIONS[key] || null,
          isSystem: true,
          updatedBy: updatedByUserId || null,
        },
      });
    }
  });
}

export class MailService {
  static async invalidateCache(): Promise<void> {
    await Promise.all([cache.del(CACHE_RUNTIME_KEY), cache.del(CACHE_SUPPORT_KEY)]);
  }

  static async getRuntimeConfig(): Promise<SmtpRuntimeConfig> {
    return cache.remember(CACHE_RUNTIME_KEY, 60, async () => {
      const rows = await db.configParameter.findMany({
        where: { key: { in: Object.values(SMTP_KEYS) } },
        select: { key: true, value: true },
      });
      const map = new Map<string, string>(rows.map((r) => [r.key, r.value]));

      const host = map.get(SMTP_KEYS.HOST) || process.env.SMTP_HOST || "";
      const portRaw = Number(map.get(SMTP_KEYS.PORT) || process.env.SMTP_PORT || 587);
      const port = Number.isFinite(portRaw) && portRaw > 0 ? portRaw : 587;
      const secureVal = map.get(SMTP_KEYS.SECURE) ?? process.env.SMTP_SECURE;
      const secure = secureVal !== undefined ? secureVal === "true" : port === 465;
      const user = map.get(SMTP_KEYS.USER) || process.env.SMTP_USER || "";
      const storedPass = map.get(SMTP_KEYS.PASS);
      const pass = storedPass
        ? decryptSecret(storedPass)
        : process.env.SMTP_PASS || "";

      const enabledRaw = map.get(SMTP_KEYS.ENABLED);
      const enabled =
        enabledRaw !== undefined
          ? enabledRaw === "true"
          : Boolean(host && user && pass);

      return {
        enabled: enabled && Boolean(host && user && pass),
        host,
        port,
        secure,
        user,
        pass,
        fromName: map.get(SMTP_KEYS.FROM_NAME) || "Flexicom ERP",
        fromEmail: map.get(SMTP_KEYS.FROM_EMAIL) || user,
        supportEmail: map.get(SMTP_KEYS.SUPPORT_EMAIL) || "",
        supportPhone: map.get(SMTP_KEYS.SUPPORT_PHONE) || "",
      };
    });
  }

  static async getPublicSettings(): Promise<SmtpPublicSettings> {
    const cfg = await MailService.getRuntimeConfig();
    return {
      enabled: cfg.enabled,
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure,
      user: cfg.user,
      hasPassword: Boolean(cfg.pass),
      fromName: cfg.fromName,
      fromEmail: cfg.fromEmail,
      supportEmail: cfg.supportEmail,
      supportPhone: cfg.supportPhone,
    };
  }

  static async getSupportContact(): Promise<PublicSupportInfo> {
    return cache.remember(CACHE_SUPPORT_KEY, 60, async () => {
      const cfg = await MailService.getRuntimeConfig();
      return {
        smtpEnabled: cfg.enabled,
        supportEmail: cfg.supportEmail,
        supportPhone: cfg.supportPhone,
      };
    });
  }

  static async saveSettings(
    input: SmtpSettingsInput,
    updatedByUserId?: string
  ): Promise<SmtpPublicSettings> {
    const parsed = SmtpSettingsSchema.parse(input);
    const hasNewPass = Boolean(parsed.pass && parsed.pass.trim().length > 0);

    if (parsed.enabled && (!hasNewPass || parsed.clearPassword)) {
      const existing = await db.configParameter.findUnique({
        where: { key: SMTP_KEYS.PASS },
        select: { value: true },
      });
      const existingPass = existing?.value ? decryptSecret(existing.value) : process.env.SMTP_PASS || "";
      if (parsed.clearPassword || !existingPass) {
        throw new ApiError(
          "SMTP Password / App Password is required to enable outgoing mail.",
          400,
          "SMTP_PASSWORD_REQUIRED"
        );
      }
    }

    const pairs: Array<[string, string]> = [
      [SMTP_KEYS.ENABLED, String(parsed.enabled)],
      [SMTP_KEYS.HOST, parsed.host],
      [SMTP_KEYS.PORT, String(parsed.port)],
      [SMTP_KEYS.SECURE, String(parsed.secure)],
      [SMTP_KEYS.USER, parsed.user],
      [SMTP_KEYS.FROM_NAME, parsed.fromName || "Flexicom ERP"],
      [SMTP_KEYS.FROM_EMAIL, parsed.fromEmail || parsed.user],
    ];
    if (parsed.supportEmail !== undefined) {
      pairs.push([SMTP_KEYS.SUPPORT_EMAIL, parsed.supportEmail]);
    }
    if (parsed.supportPhone !== undefined) {
      pairs.push([SMTP_KEYS.SUPPORT_PHONE, parsed.supportPhone]);
    }

    if (parsed.clearPassword) {
      pairs.push([SMTP_KEYS.PASS, ""]);
    } else if (parsed.pass && parsed.pass.trim().length > 0) {
      pairs.push([SMTP_KEYS.PASS, encryptSecret(parsed.pass.trim())]);
    }

    await upsertConfigPairs(pairs, updatedByUserId);
    await MailService.invalidateCache();
    return MailService.getPublicSettings();
  }

  static async saveSupportSettings(
    input: SupportSettingsInput,
    updatedByUserId?: string
  ): Promise<PublicSupportInfo> {
    const parsed = SupportSettingsSchema.parse(input);
    await upsertConfigPairs(
      [
        [SMTP_KEYS.SUPPORT_EMAIL, parsed.supportEmail],
        [SMTP_KEYS.SUPPORT_PHONE, parsed.supportPhone],
      ],
      updatedByUserId
    );
    await MailService.invalidateCache();
    return MailService.getSupportContact();
  }

  static async sendMail(params: {
    to: string;
    subject: string;
    text: string;
    html: string;
    replyTo?: string;
    attachments?: MailAttachment[];
  }): Promise<{ ok: boolean; messageId?: string; reason?: string }> {
    const cfg = await MailService.getRuntimeConfig();
    if (!cfg.enabled || !cfg.host || !cfg.user || !cfg.pass) {
      throw new ApiError(
        "Email service is not configured yet. Enable SMTP under Organization Settings → Email & SMTP.",
        422,
        "SMTP_NOT_CONFIGURED"
      );
    }

    const transporter = createSmtpTransport(cfg);

    const fromAddress = cfg.fromEmail || cfg.user;
    const fromHeader = cfg.fromName
      ? `"${cfg.fromName.replace(/"/g, "")}" <${fromAddress}>`
      : fromAddress;

    try {
      const attachments = buildNodemailerAttachments(params.html, params.attachments);
      const info = await transporter.sendMail({
        from: fromHeader,
        to: params.to,
        ...(params.replyTo ? { replyTo: params.replyTo } : {}),
        subject: params.subject,
        text: params.text,
        html: params.html,
        ...(attachments ? { attachments } : {}),
      });

      return { ok: true, messageId: info.messageId };
    } catch (err) {
      throw new ApiError(
        classifySmtpError(err, cfg.host, cfg.port),
        502,
        "SMTP_DELIVERY_FAILED"
      );
    }
  }

  static async sendTestEmail(toEmail: string): Promise<{ messageId?: string }> {
    const cfg = await MailService.getRuntimeConfig();
    if (!cfg.host || !cfg.user || !cfg.pass) {
      throw new ApiError(
        "Save SMTP Host, Username, and Password first before sending a test email.",
        422,
        "SMTP_NOT_CONFIGURED"
      );
    }

    const transporter = createSmtpTransport(cfg);

    try {
      await transporter.verify();

      const fromAddress = cfg.fromEmail || cfg.user;
      const fromHeader = cfg.fromName
        ? `"${cfg.fromName.replace(/"/g, "")}" <${fromAddress}>`
        : fromAddress;

      const rendered = buildSmtpTestEmail({
        host: cfg.host,
        port: cfg.port,
        secure: cfg.secure,
        senderEmail: fromAddress,
      });

      const info = await transporter.sendMail({
        from: fromHeader,
        to: toEmail,
        subject: "Flexicom ERP — SMTP Connection Verified",
        text: rendered.text,
        html: rendered.html,
        ...(rendered.inlineAttachments.length > 0
          ? { attachments: rendered.inlineAttachments }
          : {}),
      });

      return { messageId: info.messageId };
    } catch (err) {
      throw new ApiError(
        classifySmtpError(err, cfg.host, cfg.port),
        400,
        "SMTP_TEST_FAILED"
      );
    }
  }
}
