import { db } from "@/lib/db";
import { UsersClient } from "./users-client";
import { getAuthenticatedUserWithRole, requirePermission } from "@/lib/permissions";
import { isSuperAdminRole } from "@/lib/rbac";
import { Module } from "@/generated/prisma";
import { Metadata } from "next";

export const metadata: Metadata = {
  title: "User Management | Flexicom ERP",
};

export const dynamic = "force-dynamic";

export default async function UsersPage() {
  await requirePermission([Module.SETTINGS, Module.USERS], "canRead");

  const [currentUser, rawUsers, roles, departments] = await Promise.all([
    getAuthenticatedUserWithRole(),
    db.user.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        role: true,
        department: true,
      },
    }),
    db.role.findMany({
      orderBy: { name: "asc" },
    }),
    db.department.findMany({
      orderBy: { name: "asc" },
    }),
  ]);

  const users = rawUsers.map(({ password: _password, ...sanitized }) => sanitized);
  const canDelete = Boolean(
    currentUser?.role &&
      (isSuperAdminRole(currentUser.role.name) ||
        currentUser.role.permissions.some(
          (p) =>
            (p.module === Module.SETTINGS ||
              p.module === Module.USERS ||
              p.module === "ALL") &&
            p.canDelete
        ))
  );

  return (
    <UsersClient
      users={users}
      roles={roles}
      departments={departments}
      currentUserId={currentUser?.id ?? null}
      canDelete={canDelete}
    />
  );
}
