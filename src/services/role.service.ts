import { db } from "@/lib/db";
import { withTransaction } from "@/lib/transaction";
import { Module } from "@/generated/prisma";
import { invalidateAuthUserCache } from "@/lib/auth-user-cache";
import { isSuperAdminRole } from "@/lib/rbac-utils";
import { isActiveRbacModule } from "@/lib/rbac-modules";
import { ApiError } from "@/lib/exceptions";

function filterActivePermissions<T extends { module: Module | string }>(perms: T[] | undefined): T[] {
  return (perms || []).filter((p) => isActiveRbacModule(String(p.module)));
}

async function invalidateRbacCaches() {
  invalidateAuthUserCache();
  try {
    const cacheMod = await import("next/cache");
    if (typeof cacheMod.revalidateTag === "function") {
      // Next 16 revalidateTag accepts (tag, profile) or (tag)
      (cacheMod.revalidateTag as (tag: string, profile?: string) => void)("rbac", "max");
    }
  } catch {
    // Ignore outside Next.js server runtime (e.g. unit tests)
  }
}

export interface RolePermissionInput {
  module: Module;
  canCreate: boolean;
  canRead: boolean;
  canUpdate: boolean;
  canDelete: boolean;
}

export interface CreateRoleInput {
  name: string;
  description?: string;
  canUploadPhoto?: boolean;
  canCapturePhoto?: boolean;
  canUnlockTimeSlots?: boolean;
  permissions: RolePermissionInput[];
}

export interface UpdateRoleInput {
  name: string;
  description?: string;
  canUploadPhoto?: boolean;
  canCapturePhoto?: boolean;
  canUnlockTimeSlots?: boolean;
  permissions: RolePermissionInput[];
}

export class RoleService {
  /**
   * List all roles with permissions and user count.
   */
  static async listRoles() {
    const roles = await db.role.findMany({
      orderBy: { name: "asc" },
      include: {
        permissions: true,
        _count: {
          select: { users: true },
        },
      },
    });
    return roles.map((role) => ({
      ...role,
      permissions: filterActivePermissions(role.permissions),
    }));
  }

  /**
   * Get single role by ID with permissions.
   */
  static async getRoleById(id: string) {
    const role = await db.role.findUnique({
      where: { id },
      include: {
        permissions: true,
        _count: {
          select: { users: true },
        },
      },
    });
    if (!role) return null;
    return {
      ...role,
      permissions: filterActivePermissions(role.permissions),
    };
  }

  /**
   * Create a new role with assigned permissions.
   */
  static async createRole(data: CreateRoleInput, options?: { actorIsSuperAdmin?: boolean }) {
    if (options && !options.actorIsSuperAdmin && isSuperAdminRole(data.name)) {
      throw new ApiError(
        "Only a Super Administrator can create a Super Admin role.",
        403,
        "PRIVILEGE_ESCALATION_FORBIDDEN"
      );
    }

    const invalidModules = (data.permissions || [])
      .map((p) => String(p.module))
      .filter((mod) => !isActiveRbacModule(mod));
    if (invalidModules.length > 0) {
      throw new ApiError(
        `Unsupported or deprecated module(s): ${invalidModules.join(", ")}`,
        400,
        "INVALID_MODULE"
      );
    }

    const existingRole = await db.role.findUnique({ where: { name: data.name } });
    if (existingRole) {
      throw new Error("A role with this name already exists.");
    }

    const result = await withTransaction(
      {
        action: "CREATE_ROLE",
        module: Module.SETTINGS,
        newValues: { name: data.name, description: data.description, permissions: data.permissions },
      },
      async (tx) => {
        const role = await tx.role.create({
          data: {
            name: data.name,
            description: data.description,
            canUploadPhoto: data.canUploadPhoto ?? false,
            canCapturePhoto: data.canCapturePhoto ?? true,
            canUnlockTimeSlots: data.canUnlockTimeSlots ?? false,
            permissions: {
              create: data.permissions,
            },
          },
          include: {
            permissions: true,
          },
        });
        return role;
      }
    );

    await invalidateRbacCaches();
    return result;
  }

  /**
   * Update role details and synchronize permission matrix.
   */
  static async updateRole(
    id: string,
    data: UpdateRoleInput,
    options?: { actorIsSuperAdmin?: boolean }
  ) {
    const oldRole = await db.role.findUnique({ where: { id }, include: { permissions: true } });
    if (!oldRole) throw new Error("Role not found");

    if (
      options &&
      !options.actorIsSuperAdmin &&
      (isSuperAdminRole(oldRole.name) || isSuperAdminRole(data.name))
    ) {
      throw new ApiError(
        "Only a Super Administrator can modify or rename a Super Admin role.",
        403,
        "PRIVILEGE_ESCALATION_FORBIDDEN"
      );
    }

    const invalidModules = (data.permissions || [])
      .map((p) => String(p.module))
      .filter((mod) => !isActiveRbacModule(mod));
    if (invalidModules.length > 0) {
      throw new ApiError(
        `Unsupported or deprecated module(s): ${invalidModules.join(", ")}`,
        400,
        "INVALID_MODULE"
      );
    }

    if (data.name !== oldRole.name) {
      const existingName = await db.role.findUnique({ where: { name: data.name } });
      if (existingName) throw new Error("A role with this name already exists.");
    }

    const result = await withTransaction(
      {
        action: "UPDATE_ROLE",
        module: Module.SETTINGS,
        oldValues: oldRole,
        newValues: { id, ...data },
      },
      async (tx) => {
        // Delete existing permissions
        await tx.rolePermission.deleteMany({
          where: { roleId: id },
        });

        // Update role and create updated permissions
        const role = await tx.role.update({
          where: { id },
          data: {
            name: data.name,
            description: data.description,
            canUploadPhoto: data.canUploadPhoto ?? false,
            canCapturePhoto: data.canCapturePhoto ?? true,
            canUnlockTimeSlots: data.canUnlockTimeSlots ?? false,
            permissions: {
              create: data.permissions,
            },
          },
          include: {
            permissions: true,
          },
        });
        return role;
      }
    );

    await invalidateRbacCaches();
    return result;
  }

  /**
   * Delete role if no active users are assigned.
   */
  static async deleteRole(id: string, options?: { actorIsSuperAdmin?: boolean }) {
    const role = await db.role.findUnique({
      where: { id },
      include: {
        users: { select: { id: true } },
        _count: { select: { users: true } },
      },
    });

    if (!role) throw new Error("Role not found");

    if (options && !options.actorIsSuperAdmin && isSuperAdminRole(role.name)) {
      throw new ApiError(
        "Only a Super Administrator can delete a Super Admin role.",
        403,
        "PRIVILEGE_ESCALATION_FORBIDDEN"
      );
    }

    const userCount = (role.users && role.users.length) || (role._count && (role._count as any).users) || 0;
    if (userCount > 0) {
      throw new Error("Cannot delete role because it is assigned to users.");
    }

    const result = await withTransaction(
      {
        action: "DELETE_ROLE",
        module: Module.SETTINGS,
        oldValues: role,
      },
      async (tx) => {
        await tx.rolePermission.deleteMany({
          where: { roleId: id },
        });

        await tx.role.delete({
          where: { id },
        });

        return { success: true, id };
      }
    );

    await invalidateRbacCaches();
    return result;
  }
}

