import { NextRequest, NextResponse } from "next/server";
import { Module } from "@/generated/prisma";
import { db } from "@/lib/db";
import { isSuperAdminRole, requireApiAuth } from "@/lib/api-auth";
import { logEvent } from "@/lib/logging";
import {
  createAmapiEnterprise,
  createOrGetPlexiWebApp,
  resolveAmapiCredentials,
  syncPlexiAmapiPolicies,
} from "@/lib/devices/amapi-client";

export const dynamic = "force-dynamic";

function buildRedirectUrl(req: NextRequest, query: string): URL {
  const configured = (process.env.NEXTAUTH_URL || process.env.NEXT_PUBLIC_APP_URL || "").trim();
  const origin =
    configured && configured.startsWith("https://")
      ? configured.replace(/\/+$/, "")
      : `${req.headers.get("x-forwarded-proto") || "https"}://${
          req.headers.get("x-forwarded-host") || req.headers.get("host") || "plexi-erp-two.vercel.app"
        }`;
  return new URL(`/dashboard/settings/devices?${query}`, origin);
}

/**
 * OAuth-like browser redirect callback invoked by Google Managed Play Enterprise Signup.
 */
export async function GET(req: NextRequest) {
  const auth = await requireApiAuth({ module: Module.SETTINGS, action: "canUpdate" });
  if (!auth.ok || !isSuperAdminRole(auth.user.role)) {
    return NextResponse.redirect(buildRedirectUrl(req, "amapi=unauthorized"));
  }

  const enterpriseToken = req.nextUrl.searchParams.get("enterpriseToken")?.trim();
  if (!enterpriseToken) {
    return NextResponse.redirect(buildRedirectUrl(req, "amapi=missing_token"));
  }

  try {
    const config = await db.deviceGovernanceConfig.findUnique({ where: { id: "singleton" } });
    const resolved = resolveAmapiCredentials(config);
    if (!resolved || !config?.amapiSignupUrlName) {
      return NextResponse.redirect(buildRedirectUrl(req, "amapi=missing_signup_state"));
    }

    const enterprise = await createAmapiEnterprise(
      resolved.creds,
      config.amapiSignupUrlName,
      enterpriseToken
    );

    // Persist enterpriseName immediately before WebApp creation so a transient failure never drops it
    await db.deviceGovernanceConfig.update({
      where: { id: "singleton" },
      data: {
        amapiEnterpriseName: enterprise.name,
        amapiSignupUrlName: null,
        updatedBy: auth.user.email || auth.user.name || auth.user.id,
      },
    });

    const appUrl = buildRedirectUrl(req, "").origin;
    const webApp = await createOrGetPlexiWebApp(
      resolved.creds,
      enterprise.name,
      appUrl,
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
      action: "Completed AMAPI Enterprise Callback Binding",
      payload: { enterpriseName: enterprise.name, webAppPackage: webApp.packageName },
      ip: req.headers.get("x-forwarded-for") || null,
      userAgent: req.headers.get("user-agent") || null,
    }).catch(() => {});

    return NextResponse.redirect(buildRedirectUrl(req, "amapi=connected"));
  } catch (err: any) {
    const msg = encodeURIComponent(err?.message || "Callback binding failed");
    return NextResponse.redirect(buildRedirectUrl(req, `amapi=error&msg=${msg}`));
  }
}
