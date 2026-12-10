import React from "react";
import { SidebarProvider } from "@/components/ui/sidebar";
import { BreadcrumbProvider } from "@/components/layout/breadcrumb-context";
import { AppSidebar } from "@/components/layout/AppSidebar";
import { AppHeader } from "@/components/layout/AppHeader";
import { DashboardMain } from "@/components/layout/DashboardMain";
import { getAuthenticatedUserWithRole } from "@/lib/permissions";
import { redirect } from "next/navigation";

import { isActiveRbacModule } from "@/lib/rbac-modules";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getAuthenticatedUserWithRole();
  if (!user || !user.isActive) {
    redirect("/auth/login");
  }

  const allowedModules: Record<string, boolean> = {};
  if (user.role?.permissions) {
    (user.role.permissions as any[]).forEach((p: any) => {
      if (p.module === "ALL" || isActiveRbacModule(String(p.module))) {
        allowedModules[p.module] = Boolean(p.canRead);
      }
    });
  }

  return (
    <SidebarProvider>
      <BreadcrumbProvider>
        <AppSidebar user={user} allowedModules={allowedModules} />
        <div className="flex flex-1 flex-col min-w-0 max-w-full overflow-hidden bg-background">
          <AppHeader userName={user.name} userEmail={user.email} />
          <DashboardMain>{children}</DashboardMain>
        </div>
      </BreadcrumbProvider>
    </SidebarProvider>
  );
}
