"use client";

import React, { createContext, useContext, useMemo } from "react";
import { hasModulePermission, PermissionRecord } from "@/lib/rbac-modules";

export interface ClientModulePermissions {
  canRead: boolean;
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
  canWrite: boolean;
  isSuperAdmin: boolean;
}

interface PermissionsContextValue {
  isSuperAdmin: boolean;
  permissions: readonly PermissionRecord[];
}

const PermissionsContext = createContext<PermissionsContextValue | null>(null);

export function PermissionsProvider({
  isSuperAdmin,
  permissions,
  children,
}: {
  isSuperAdmin: boolean;
  permissions: readonly PermissionRecord[];
  children: React.ReactNode;
}) {
  const value = useMemo(
    () => ({ isSuperAdmin, permissions }),
    [isSuperAdmin, permissions]
  );

  return (
    <PermissionsContext.Provider value={value}>
      {children}
    </PermissionsContext.Provider>
  );
}

/**
 * Resolves module CRUD capabilities hydrated from the server DB in DashboardLayout.
 * Fails closed when no context is present.
 */
export function useModulePermissions(
  moduleOrModules: string | ReadonlyArray<string>
): ClientModulePermissions {
  const ctx = useContext(PermissionsContext);
  const key = Array.isArray(moduleOrModules)
    ? moduleOrModules.join(",")
    : String(moduleOrModules);

  return useMemo(() => {
    if (!ctx) {
      return {
        canRead: false,
        canCreate: false,
        canUpdate: false,
        canDelete: false,
        canWrite: false,
        isSuperAdmin: false,
      };
    }

    if (ctx.isSuperAdmin) {
      return {
        canRead: true,
        canCreate: true,
        canUpdate: true,
        canDelete: true,
        canWrite: true,
        isSuperAdmin: true,
      };
    }

    const canRead = hasModulePermission(ctx.permissions, moduleOrModules, "canRead");
    const canCreate = hasModulePermission(ctx.permissions, moduleOrModules, "canCreate");
    const canUpdate = hasModulePermission(ctx.permissions, moduleOrModules, "canUpdate");
    const canDelete = hasModulePermission(ctx.permissions, moduleOrModules, "canDelete");

    return {
      canRead,
      canCreate,
      canUpdate,
      canDelete,
      canWrite: canCreate || canUpdate,
      isSuperAdmin: false,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx, key]);
}
