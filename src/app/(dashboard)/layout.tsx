import React from "react";
import { SidebarProvider } from "@/components/ui/sidebar";
import { BreadcrumbProvider } from "@/components/layout/breadcrumb-context";
import { AppSidebar } from "@/components/layout/AppSidebar";
import { AppHeader } from "@/components/layout/AppHeader";
import { DashboardMain } from "@/components/layout/DashboardMain";
import { getAuthenticatedUserWithRole } from "@/lib/permissions";
import { redirect } from "next/navigation";

import { isActiveRbacModule, PermissionRecord } from "@/lib/rbac-modules";
import { isSuperAdminRole } from "@/lib/rbac";
import { PermissionsProvider } from "@/components/providers/PermissionsProvider";
import { KioskProvider } from "@/components/providers/KioskProvider";
import { DeviceSessionGuard } from "@/components/devices/DeviceSessionGuard";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getAuthenticatedUserWithRole();
  if (!user || !user.isActive) {
    redirect("/auth/login");
  }

  const isSuperAdmin = isSuperAdminRole(user.role?.name);
  const clientPermissions: PermissionRecord[] = [];
  const allowedModules: Record<string, boolean> = {};
  if (user.role?.permissions) {
    (user.role.permissions as any[]).forEach((p: any) => {
      if (p.module === "ALL" || isActiveRbacModule(String(p.module))) {
        allowedModules[p.module] = Boolean(p.canRead);
        clientPermissions.push({
          module: String(p.module),
          canRead: Boolean(p.canRead),
          canCreate: Boolean(p.canCreate),
          canUpdate: Boolean(p.canUpdate),
          canDelete: Boolean(p.canDelete),
        });
      }
    });
  }

  return (
    <PermissionsProvider isSuperAdmin={isSuperAdmin} permissions={clientPermissions}>
      <KioskProvider>
        <SidebarProvider>
          <BreadcrumbProvider>
            <AppSidebar user={user} allowedModules={allowedModules} />
            <div className="flex flex-1 flex-col min-w-0 max-w-full overflow-hidden bg-background">
              <AppHeader userName={user.name} userEmail={user.email} />
              <DashboardMain>
                <DeviceSessionGuard>{children}</DeviceSessionGuard>
              </DashboardMain>
            </div>
          </BreadcrumbProvider>
        </SidebarProvider>
      </KioskProvider>
    </PermissionsProvider>
  );
}
