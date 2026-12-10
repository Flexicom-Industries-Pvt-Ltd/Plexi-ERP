import { Metadata } from "next";
import { db } from "@/lib/db";
import { RolesClient } from "./roles-client";
import { Module } from "@/generated/prisma";
import { requirePermission } from "@/lib/permissions";
import { ACTIVE_MODULE_VALUES, isActiveRbacModule } from "@/lib/rbac-modules";

export const metadata: Metadata = {
  title: "Role Management",
  description: "Manage system roles and permissions",
};

export const dynamic = "force-dynamic";

export default async function RolesPage() {
  await requirePermission(Module.SETTINGS, "canRead");

  const rawRoles = await db.role.findMany({
    include: {
      permissions: true,
      _count: {
        select: { users: true },
      },
    },
    orderBy: {
      name: "asc",
    },
  });

  const roles = rawRoles.map((role) => ({
    ...role,
    permissions: (role.permissions || []).filter((p) => isActiveRbacModule(String(p.module))),
  }));

  const modules = [...ACTIVE_MODULE_VALUES] as string[];

  return <RolesClient roles={roles} modules={modules} />;
}
