import { db } from "@/lib/db";
import { Module } from "@/generated/prisma";
import { unstable_cache } from "next/cache";
import { isSuperAdminRole, PermissionAction } from "@/lib/rbac-utils";
import { isActiveRbacModule } from "@/lib/rbac-modules";

export { isSuperAdminRole };
export type { PermissionAction };

export const getRolePermissions = unstable_cache(
  async (roleName: string, moduleName: Module) => {
    const role = await db.role.findUnique({
      where: { name: roleName },
      include: {
        permissions: {
          where: { module: moduleName },
        },
      },
    });

    if (!role || role.permissions.length === 0) {
      return null;
    }

    return role.permissions[0];
  },
  ["role-permissions"],
  { tags: ["rbac"] }
);

export async function hasPermission(
  roleName: string,
  moduleName: Module,
  action: PermissionAction
): Promise<boolean> {
  // Canonical escape hatch for System Admins & Super Admins (ERP-010)
  if (isSuperAdminRole(roleName)) {
    return true;
  }

  if (!isActiveRbacModule(moduleName)) {
    return false;
  }

  const permission = await getRolePermissions(roleName, moduleName);

  if (!permission) {
    return false;
  }

  return permission[action] === true;
}
