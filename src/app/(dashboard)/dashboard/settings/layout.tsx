import { Module } from "@/generated/prisma";
import { SettingsShellHeader } from "@/components/settings/SettingsShellHeader";
import { getAuthenticatedUserWithRole } from "@/lib/permissions";
import { isSuperAdminRole } from "@/lib/rbac-utils";
import { hasModulePermission } from "@/lib/rbac-modules";

export default async function SettingsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getAuthenticatedUserWithRole();
  const isSuperAdmin = isSuperAdminRole(user?.role?.name);
  const perms = user?.role?.permissions || [];

  const hasSettingsAccess =
    isSuperAdmin || hasModulePermission(perms, Module.SETTINGS, "canRead");
  const hasUsersAccess =
    isSuperAdmin || hasModulePermission(perms, [Module.USERS, Module.SETTINGS], "canRead");

  return (
    <div className="w-full max-w-[1400px] mx-auto px-4 sm:px-6 py-4 sm:py-5 space-y-5 text-[#111111]">
      <SettingsShellHeader
        hasSettingsAccess={hasSettingsAccess}
        hasUsersAccess={hasUsersAccess}
      />
      <div>{children}</div>
    </div>
  );
}
