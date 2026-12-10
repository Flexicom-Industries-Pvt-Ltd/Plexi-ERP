import { auth } from "@/auth";
import { Module } from "@/generated/prisma";
import { apiError } from "./api-response";
import { NextResponse } from "next/server";
import type { Session } from "next-auth";
import { isSuperAdminRole } from "@/lib/rbac";
import { hasModulePermission, RbacAction } from "@/lib/rbac-modules";

export type ApiAction = RbacAction;

export interface ApiAuthOptions {
  module?: Module | Module[];
  action?: ApiAction;
}

export type ApiAuthResult =
  | {
      ok: true;
      session: Session;
      user: NonNullable<Session["user"]>;
    }
  | {
      ok: false;
      response: NextResponse;
    };

export { isSuperAdminRole };

/**
 * requireApiAuth
 * High-performance API authentication & authorization helper.
 * Enforces active account status and active module-level permissions.
 */
export async function requireApiAuth(options: ApiAuthOptions = {}): Promise<ApiAuthResult> {
  const session = (await auth()) as Session | null;
  if (!session?.user) {
    return {
      ok: false,
      response: apiError("Unauthorized", 401),
    };
  }

  // Enforce account active status and valid role (ERP-001, ERP-033, ERP-040)
  if (
    (session.user as any).isActive === false ||
    session.user.role === "DEACTIVATED" ||
    session.user.role === "NO_ROLE"
  ) {
    return {
      ok: false,
      response: apiError("Forbidden: Account has been deactivated or has no role", 403),
    };
  }

  const { module, action = "canRead" } = options;
  if (!module) {
    return { ok: true, session, user: session.user };
  }

  const roleName = session.user.role || (session.user as { roleName?: string }).roleName;
  if (isSuperAdminRole(roleName)) {
    return { ok: true, session, user: session.user };
  }

  const permissions = (session.user.permissions as Array<{ module: string; [key: string]: unknown }>) || [];
  if (!hasModulePermission(permissions, module, action)) {
    return {
      ok: false,
      response: apiError("Forbidden: Insufficient module permissions", 403),
    };
  }

  return { ok: true, session, user: session.user };
}

/**
 * Shared adapter for module permission helpers that return `{ ok, status, error } | { ok, session }`.
 */
export async function requireModuleApiPermission(
  module: Module | Module[],
  action: ApiAction
) {
  const res = await requireApiAuth({ module, action });
  if (!res.ok) {
    const status = res.response.status;
    return {
      ok: false as const,
      status,
      error: status === 401 ? "Unauthorized" : "Forbidden",
    };
  }
  return { ok: true as const, session: res.session };
}
