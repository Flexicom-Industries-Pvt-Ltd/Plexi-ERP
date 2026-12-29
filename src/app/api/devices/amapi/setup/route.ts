import crypto from "crypto";
import { NextRequest } from "next/server";
import { z } from "zod";
import { Module } from "@/generated/prisma";
import { db } from "@/lib/db";
import { apiError, apiSuccess } from "@/lib/api-response";
import { isSuperAdminRole, requireApiAuth } from "@/lib/api-auth";
import { logEvent } from "@/lib/logging";
import {
  createAmapiEnterprise,
  createAmapiSignupUrl,
  createOrGetPlexiWebApp,
  encryptAmapiSecret,
  listAmapiDevices,
  listAmapiEnterprises,
  parseAmapiServiceAccountJson,
  resolveAmapiCredentials,
  syncPlexiAmapiPolicies,
} from "@/lib/devices/amapi-client";

export const dynamic = "force-dynamic";

const SetupActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("save-credentials"),
    serviceAccountJson: z.string().min(20),
    adminEmail: z.string().email().optional().or(z.literal("")),
  }),
  z.object({
    action: z.literal("create-signup-url"),
    adminEmail: z.string().email().optional().or(z.literal("")),
  }),
  z.object({
    action: z.literal("complete-enterprise"),
    enterpriseToken: z.string().min(10),
    signupUrlName: z.string().optional(),
  }),
  z.object({
    action: z.literal("sync-policies"),
    appUrl: z.string().url().optional(),
  }),
  z.object({
    action: z.literal("sync-devices"),
  }),
  z.object({
    action: z.literal("disconnect"),
  }),
]);

function getPublicOrigin(req: NextRequest): string {
  const configured = (process.env.NEXTAUTH_URL || process.env.NEXT_PUBLIC_APP_URL || "").trim();
  if (configured && configured.startsWith("https://")) {
    return configured.replace(/\/+$/, "");
  }
  const proto = req.headers.get("x-forwarded-proto") || "https";
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || "plexi-erp-two.vercel.app";
  return `${proto}://${host}`;
}

export async function GET(req: NextRequest) {
  const auth = await requireApiAuth({ module: Module.SETTINGS, action: "canRead" });
  if (!auth.ok) return auth.response;

  let config = await db.deviceGovernanceConfig.upsert({
    where: { id: "singleton" },
    create: { id: "singleton" },
    update: {},
  });

  const resolved = resolveAmapiCredentials(config);

  // Auto-recover if Google created the Enterprise during signup callback before WebApp setup finished
  if (resolved && !config.amapiEnterpriseName) {
    try {
      const enterprises = await listAmapiEnterprises(resolved.creds);
      if (enterprises.length > 0 && enterprises[0]?.name) {
        const enterpriseName = enterprises[0].name;
        const origin = getPublicOrigin(req);
        const webApp = await createOrGetPlexiWebApp(
          resolved.creds,
          enterpriseName,
          origin,
          config.amapiWebAppName
        );
        await syncPlexiAmapiPolicies(
          resolved.creds,
          enterpriseName,
          webApp.packageName,
          config.amapiLockedPolicyId,
          config.amapiUnlockedPolicyId
        );
        config = await db.deviceGovernanceConfig.update({
          where: { id: "singleton" },
          data: {
            amapiEnterpriseName: enterpriseName,
            amapiSignupUrlName: null,
            amapiWebAppName: webApp.name,
            amapiWebAppPackage: webApp.packageName,
          },
        });
      }
    } catch {
      // Leave state unchanged if Google has no bound enterprise yet
    }
  }

  let enrolledDevices: any[] = [];
  if (resolved && config.amapiEnterpriseName) {
    try {
      enrolledDevices = await listAmapiDevices(resolved.creds, config.amapiEnterpriseName);
    } catch {
      // Non-fatal preview list error
    }
  }

  return apiSuccess({
    hasCredentials: Boolean(resolved),
    credentialSource: resolved?.source || null,
    projectId: resolved?.creds.project_id || config.amapiProjectId || null,
    clientEmail: resolved?.creds.client_email || config.amapiClientEmail || null,
    signupUrlPending: Boolean(config.amapiSignupUrlName && !config.amapiEnterpriseName),
    enterpriseName: config.amapiEnterpriseName || null,
    webAppPackage: config.amapiWebAppPackage || null,
    lockedPolicyId: config.amapiLockedPolicyId,
    unlockedPolicyId: config.amapiUnlockedPolicyId,
    amapiDeviceCount: enrolledDevices.length,
    amapiDevices: enrolledDevices.map((d) => ({
      name: d.name,
      serialNumber: d.hardwareInfo?.serialNumber || null,
      model: [d.hardwareInfo?.brand, d.hardwareInfo?.model].filter(Boolean).join(" ") || null,
      androidVersion: d.softwareInfo?.androidVersion || null,
      state: d.state || null,
      appliedPolicyName: d.appliedPolicyName || d.policyName || null,
      lastStatusReportTime: d.lastStatusReportTime || null,
    })),
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireApiAuth({ module: Module.SETTINGS, action: "canUpdate" });
  if (!auth.ok) return auth.response;
  if (!isSuperAdminRole(auth.user.role)) {
    return apiError("Only Superadmins can configure Android Enterprise (AMAPI)", 403);
  }

  try {
    const body = await req.json().catch(() => null);
    const parsed = SetupActionSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(parsed.error.issues[0]?.message || "Invalid AMAPI setup request", 400);
    }

    const ip = req.headers.get("x-forwarded-for") || req.headers.get("x-real-ip") || null;
    const userAgent = req.headers.get("user-agent") || null;
    const origin = getPublicOrigin(req);
    const callbackUrl = `${origin}/api/devices/amapi/callback`;

    const config = await db.deviceGovernanceConfig.upsert({
      where: { id: "singleton" },
      create: { id: "singleton" },
      update: {},
    });

    if (parsed.data.action === "save-credentials") {
      const creds = parseAmapiServiceAccountJson(parsed.data.serviceAccountJson);
      const sealed = encryptAmapiSecret(JSON.stringify(creds));

      let signup: { name: string; url: string } | null = null;
      if (!config.amapiEnterpriseName) {
        signup = await createAmapiSignupUrl(creds, callbackUrl, parsed.data.adminEmail || undefined);
      }

      await db.deviceGovernanceConfig.update({
        where: { id: "singleton" },
        data: {
          amapiServiceAccountEnc: sealed,
          amapiProjectId: creds.project_id,
          amapiClientEmail: creds.client_email,
          ...(signup ? { amapiSignupUrlName: signup.name } : {}),
          updatedBy: auth.user.email || auth.user.name || auth.user.id,
        },
      });

      await logEvent({
        userId: auth.user.id,
        module: "SETTINGS",
        severity: "NOTICE",
        action: "Saved AMAPI Service Account Credentials",
        payload: { projectId: creds.project_id, clientEmail: creds.client_email },
        ip,
        userAgent,
      }).catch(() => {});

      return apiSuccess({
        projectId: creds.project_id,
        clientEmail: creds.client_email,
        signupUrl: signup?.url || null,
        signupUrlName: signup?.name || null,
        message: "Google Service Account verified & sealed securely",
      });
    }

    if (parsed.data.action === "disconnect") {
      await db.deviceGovernanceConfig.update({
        where: { id: "singleton" },
        data: {
          amapiServiceAccountEnc: null,
          amapiProjectId: null,
          amapiClientEmail: null,
          amapiSignupUrlName: null,
          amapiEnterpriseName: null,
          amapiWebAppName: null,
          amapiWebAppPackage: null,
          updatedBy: auth.user.email || auth.user.name || auth.user.id,
        },
      });
      await logEvent({
        userId: auth.user.id,
        module: "SETTINGS",
        severity: "NOTICE",
        action: "Disconnected AMAPI Enterprise",
        ip,
        userAgent,
      }).catch(() => {});
      return apiSuccess({ disconnected: true });
    }

    const resolved = resolveAmapiCredentials(config);
    if (!resolved) {
      return apiError("Upload your Google Cloud Service Account JSON first", 400);
    }

    if (parsed.data.action === "create-signup-url") {
      const signup = await createAmapiSignupUrl(
        resolved.creds,
        callbackUrl,
        parsed.data.adminEmail || undefined
      );
      await db.deviceGovernanceConfig.update({
        where: { id: "singleton" },
        data: {
          amapiProjectId: resolved.creds.project_id,
          amapiClientEmail: resolved.creds.client_email,
          amapiSignupUrlName: signup.name,
          updatedBy: auth.user.email || auth.user.name || auth.user.id,
        },
      });
      return apiSuccess({ signupUrl: signup.url, signupUrlName: signup.name });
    }

    if (parsed.data.action === "complete-enterprise") {
      const signupName = parsed.data.signupUrlName || config.amapiSignupUrlName;
      if (!signupName) {
        return apiError("No pending signup session found. Generate a new Signup URL first.", 400);
      }
      const enterprise = await createAmapiEnterprise(
        resolved.creds,
        signupName,
        parsed.data.enterpriseToken
      );

      await db.deviceGovernanceConfig.update({
        where: { id: "singleton" },
        data: {
          amapiEnterpriseName: enterprise.name,
          amapiSignupUrlName: null,
          updatedBy: auth.user.email || auth.user.name || auth.user.id,
        },
      });

      const webApp = await createOrGetPlexiWebApp(
        resolved.creds,
        enterprise.name,
        origin,
        config.amapiWebAppName
      );
      await syncPlexiAmapiPolicies(
        resolved.creds,
        enterprise.name,
        webApp.packageName,
        config.amapiLockedPolicyId,
        config.amapiUnlockedPolicyId
      );

      await db.deviceGovernanceConfig.update({
        where: { id: "singleton" },
        data: {
          amapiWebAppName: webApp.name,
          amapiWebAppPackage: webApp.packageName,
          updatedBy: auth.user.email || auth.user.name || auth.user.id,
        },
      });

      await logEvent({
        userId: auth.user.id,
        module: "SETTINGS",
        severity: "NOTICE",
        action: "Bound Android Enterprise & Kiosk Policies",
        payload: { enterpriseName: enterprise.name, webAppPackage: webApp.packageName },
        ip,
        userAgent,
      }).catch(() => {});

      return apiSuccess({
        enterpriseName: enterprise.name,
        webAppPackage: webApp.packageName,
        message: "Android Enterprise & Plexi ERP Kiosk policies configured",
      });
    }

    if (!config.amapiEnterpriseName) {
      return apiError("Complete Gmail Enterprise authorization first", 400);
    }

    if (parsed.data.action === "sync-policies") {
      const webApp = await createOrGetPlexiWebApp(
        resolved.creds,
        config.amapiEnterpriseName,
        parsed.data.appUrl || origin,
        config.amapiWebAppName
      );
      await syncPlexiAmapiPolicies(
        resolved.creds,
        config.amapiEnterpriseName,
        webApp.packageName,
        config.amapiLockedPolicyId,
        config.amapiUnlockedPolicyId
      );
      await db.deviceGovernanceConfig.update({
        where: { id: "singleton" },
        data: {
          amapiWebAppName: webApp.name,
          amapiWebAppPackage: webApp.packageName,
          updatedBy: auth.user.email || auth.user.name || auth.user.id,
        },
      });
      return apiSuccess({
        webAppPackage: webApp.packageName,
        message: "Locked & Unlocked AMAPI policies synced",
      });
    }

    // sync-devices
    const amapiDevices = await listAmapiDevices(resolved.creds, config.amapiEnterpriseName);
    let createdCount = 0;
    let updatedCount = 0;

    for (const dev of amapiDevices) {
      const modelLabel =
        [dev.hardwareInfo?.brand, dev.hardwareInfo?.model].filter(Boolean).join(" ").trim() ||
        "Android Floor Tablet";
      const serial = dev.hardwareInfo?.serialNumber?.trim() || null;
      const applied = (dev.appliedPolicyName || dev.policyName || "").toLowerCase();
      const isLocked = applied.endsWith(`/${config.amapiLockedPolicyId.toLowerCase()}`);

      const existing = await db.registeredDevice.findUnique({
        where: { amapiDeviceName: dev.name },
      });

      if (existing) {
        await db.registeredDevice.update({
          where: { id: existing.id },
          data: {
            amapiSerialNumber: serial,
            amapiModel: modelLabel,
            amapiPolicyName: dev.appliedPolicyName || dev.policyName || null,
            amapiLastSyncAt: new Date(),
            kioskLocked: isLocked,
            lastSeenAt: dev.lastStatusReportTime ? new Date(dev.lastStatusReportTime) : new Date(),
          },
        });
        updatedCount++;
      } else {
        const deviceIdSuffix = dev.name.split("/").pop() || crypto.randomBytes(4).toString("hex");
        await db.registeredDevice.create({
          data: {
            deviceToken: `amapi-${deviceIdSuffix}`,
            name: `${modelLabel}${serial ? ` (${serial.slice(-6)})` : ""}`,
            deviceClass: "TABLET",
            runtime: "PWA",
            platform: `Android ${dev.softwareInfo?.androidVersion || ""}`.trim(),
            browserOrApp: "AMAPI Dedicated Kiosk",
            accessStatus: "APPROVED",
            kioskLocked: isLocked,
            amapiDeviceName: dev.name,
            amapiSerialNumber: serial,
            amapiModel: modelLabel,
            amapiPolicyName: dev.appliedPolicyName || dev.policyName || null,
            amapiLastSyncAt: new Date(),
            lastSeenAt: dev.lastStatusReportTime ? new Date(dev.lastStatusReportTime) : new Date(),
            approvedBy: auth.user.email || "AMAPI Enterprise",
            approvedAt: new Date(),
          },
        });
        createdCount++;
      }
    }

    await logEvent({
      userId: auth.user.id,
      module: "SETTINGS",
      severity: "NOTICE",
      action: `Synced ${amapiDevices.length} AMAPI Floor Tablets`,
      payload: { total: amapiDevices.length, createdCount, updatedCount },
      ip,
      userAgent,
    }).catch(() => {});

    return apiSuccess({
      total: amapiDevices.length,
      createdCount,
      updatedCount,
      message: `Synced ${amapiDevices.length} enrolled tablet(s) from Google Enterprise`,
    });
  } catch (err: any) {
    return apiError(err?.message || "AMAPI setup action failed", 500);
  }
}
