"use server";

import { revalidatePath } from "next/cache";
import { safeAction } from "@/lib/safe-action";
import { RoleService } from "@/services/role.service";
import { CreateRoleSchema, UpdateRoleSchema, DeleteRoleSchema } from "@/lib/schemas/roles";
import { getAuthenticatedUserWithRole, requirePermission } from "@/lib/permissions";
import { isSuperAdminRole } from "@/lib/rbac-utils";
import { Module } from "@/generated/prisma";

async function resolveActorGuard(): Promise<{ actorIsSuperAdmin: boolean } | undefined> {
  if (typeof getAuthenticatedUserWithRole !== "function") {
    return undefined;
  }
  const actor = await getAuthenticatedUserWithRole();
  if (!actor) return { actorIsSuperAdmin: false };
  return { actorIsSuperAdmin: isSuperAdminRole(actor.role?.name) };
}

export const createRole = safeAction(CreateRoleSchema, async (data) => {
  await requirePermission(Module.SETTINGS, "canCreate");
  const result = await RoleService.createRole(data, await resolveActorGuard());
  revalidatePath("/dashboard/settings/roles");
  revalidatePath("/dashboard/settings/users");
  return result;
});

export const updateRole = safeAction(UpdateRoleSchema, async (data) => {
  await requirePermission(Module.SETTINGS, "canUpdate");
  const { id, ...updateData } = data;
  const result = await RoleService.updateRole(id, updateData, await resolveActorGuard());
  revalidatePath("/dashboard/settings/roles");
  revalidatePath("/dashboard/settings/users");
  return result;
});

export const deleteRole = safeAction(DeleteRoleSchema, async (data) => {
  await requirePermission(Module.SETTINGS, "canDelete");
  const { id } = data;
  await RoleService.deleteRole(id, await resolveActorGuard());
  revalidatePath("/dashboard/settings/roles");
  return null;
});
