import { Module } from "@/generated/prisma";
import { isSuperAdminRole, requireModuleApiPermission } from "@/lib/api-auth";
import { hasModulePermission } from "@/lib/rbac-modules";

type ProductionAction = "canRead" | "canCreate" | "canUpdate" | "canDelete";

export async function requireProductionApiPermission(action: ProductionAction) {
  return requireModuleApiPermission(Module.PRODUCTION, action);
}

export function canOverrideProductionRules(session: {
  role?: string;
  permissions?: { module: string; canUpdate?: boolean }[];
}) {
  if (isSuperAdminRole(session.role)) return true;
  return hasModulePermission(session.permissions, Module.PRODUCTION, "canUpdate");
}
