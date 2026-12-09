import React from "react";
import { redirect } from "next/navigation";
import { getAuthenticatedUserWithRole } from "@/lib/permissions";
import { isSuperAdminRole } from "@/lib/api-auth";
import { DashboardService } from "@/services/dashboard.service";
import { CommandCenterClient } from "@/components/dashboard/CommandCenterClient";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const user = await getAuthenticatedUserWithRole();
  if (!user || !user.isActive) {
    redirect("/auth/login");
  }

  const roleName = user.role?.name || "Operator";
  const isSuperAdmin = isSuperAdminRole(roleName);
  const permissions =
    (user.role?.permissions as Array<{ module: string; canRead?: boolean }>) || [];

  const initialData = await DashboardService.getOverview({
    isSuperAdmin,
    permissions,
    scope: "today",
  });

  return (
    <CommandCenterClient
      initialData={initialData}
      userName={user.name || user.email || "Team Member"}
      roleName={roleName}
    />
  );
}
