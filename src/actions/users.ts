"use server";

import { revalidatePath } from "next/cache";
import { safeAction } from "@/lib/safe-action";
import { UserService } from "@/services/user.service";
import {
  CreateUserSchema,
  UpdateUserSchema,
  ToggleStatusSchema,
  DeleteUserSchema,
  UpdateProfileSchema,
} from "@/lib/schemas/users";
import { requirePermission } from "@/lib/permissions";
import { isSuperAdminRole } from "@/lib/rbac-utils";
import { Module } from "@/generated/prisma";
import { auth } from "@/auth";

async function getActorContext() {
  const session = await auth();
  const roleName =
    session?.user?.role || (session?.user as { roleName?: string } | undefined)?.roleName;
  return {
    userId: session?.user?.id,
    actorIsSuperAdmin: isSuperAdminRole(roleName),
  };
}

export const createUser = safeAction(CreateUserSchema, async (data) => {
  await requirePermission([Module.SETTINGS, Module.USERS], "canCreate");
  const { actorIsSuperAdmin } = await getActorContext();
  const result = await UserService.createUser(data, { actorIsSuperAdmin });
  revalidatePath("/dashboard/settings/users");
  return result;
});

export const updateUser = safeAction(UpdateUserSchema, async (data) => {
  await requirePermission([Module.SETTINGS, Module.USERS], "canUpdate");
  const { actorIsSuperAdmin } = await getActorContext();
  const { id, ...updateData } = data;
  const result = await UserService.updateUser(id, updateData, { actorIsSuperAdmin });
  revalidatePath("/dashboard/settings/users");
  return result;
});

export const toggleUserStatus = safeAction(ToggleStatusSchema, async (data) => {
  await requirePermission([Module.SETTINGS, Module.USERS], "canUpdate");
  const { actorIsSuperAdmin } = await getActorContext();
  const { id, isActive } = data;
  const result = await UserService.toggleStatus(id, isActive, { actorIsSuperAdmin });
  revalidatePath("/dashboard/settings/users");
  return { id: result.id, isActive: result.isActive };
});

export const deleteUser = safeAction(DeleteUserSchema, async (data) => {
  await requirePermission([Module.SETTINGS, Module.USERS], "canDelete");
  const { userId, actorIsSuperAdmin } = await getActorContext();
  const result = await UserService.deleteUser(data.id, userId, { actorIsSuperAdmin });
  revalidatePath("/dashboard/settings/users");
  return result;
});

export const updateProfile = safeAction(UpdateProfileSchema, async (data) => {
  const session = await auth();
  if (!session?.user?.id) {
    throw new Error("Unauthorized");
  }
  if (session.user.id !== data.id) {
    await requirePermission([Module.SETTINGS, Module.USERS], "canUpdate");
  }
  const roleName =
    session.user.role || (session.user as { roleName?: string }).roleName;
  const { id, ...updateData } = data;
  const result = await UserService.updateUser(id, updateData, {
    actorIsSuperAdmin: isSuperAdminRole(roleName),
  });
  revalidatePath("/dashboard/profile");
  return result;
});
