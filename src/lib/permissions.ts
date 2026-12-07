import { cache } from "react";
import { auth } from "@/auth";
import { getCachedAuthUser } from "@/lib/auth-user-cache";
import { Module } from "@/generated/prisma";
import { redirect } from "next/navigation";
import { isSuperAdminRole } from "@/lib/rbac";

/**
 * getAuthenticatedUserWithRole
 * Cached per-request using React cache() and backed by shared 15s RBAC container cache
 * to eliminate duplicate queries across middleware, DashboardLayout, and Page requirePermission calls.
 */
export const getAuthenticatedUserWithRole = cache(async () => {
  const session = await auth();
  if (!session?.user?.id && !session?.user?.email) {
    return null;
  }

  return getCachedAuthUser({
    id: session.user.id,
    email: session.user.email,
  });
});

/**
 * requirePermission
 * Checks if the currently authenticated user has the required permission for a specific module.
 * If they do not have the permission, it instantly redirects them to an unauthorized page.
 */
export async function requirePermission(
  module: Module | Module[], 
  action: "canRead" | "canCreate" | "canUpdate" | "canDelete"
) {
  const session = await auth();
  if (!session?.user) {
    redirect("/auth/login");
  }

  // 1. Strict verification of active user status from database (ERP-001, ERP-033, ERP-040)
  const user = await getAuthenticatedUserWithRole();
  if (!user || !user.isActive) {
    redirect("/auth/login?error=account_inactive");
  }

  // User must have an active role in the database
  if (!user.role) {
    redirect("/dashboard/unauthorized");
  }

  // 2. Admin role bypass (case-insensitive & variant-aware) - only legitimate SuperAdmin/SystemAdmin
  const userRoleName = user.role.name;
  if (isSuperAdminRole(userRoleName)) {
    return true;
  }

  const allowedModules = Array.isArray(module) ? module : [module];
  const permissions = (user.role.permissions as any[]) || [];
  const hasModulePerm = allowedModules.some((mod) =>
    permissions.some((p: any) => (p.module === mod || p.module === ("ALL" as any)) && Boolean(p[action]))
  );
  if (!hasModulePerm) {
    redirect("/dashboard/unauthorized");
  }

  return true;
}

