import { Metadata } from "next";
import { Module } from "@/generated/prisma";
import { requirePermission, getAuthenticatedUserWithRole } from "@/lib/permissions";
import { isSuperAdminRole } from "@/lib/rbac";
import { PermissionRecord } from "@/lib/rbac-modules";
import { ProductionApprovalsService } from "@/services/production-approvals.service";
import { ShiftApprovalsClient } from "@/components/production/ShiftApprovalsClient";

export const metadata: Metadata = {
  title: "Shift Approvals | Flexicom ERP",
  description: "Unified production shift sign-off queue across all permitted manufacturing lines",
};

export const dynamic = "force-dynamic";

export default async function ShiftApprovalsPage() {
  await requirePermission(
    [
      Module.PRODUCTION,
      Module.TAPE_PLANT,
      Module.LOOM,
      Module.LAMINATION,
      Module.PRINTING,
      Module.CONVERTEX,
      Module.VALVOMATIC,
      Module.RECYCLING_PLANT,
    ],
    "canRead"
  );

  const user = await getAuthenticatedUserWithRole();
  const roleName = user?.role?.name || "Operator";
  const initialData = await ProductionApprovalsService.listQueue(
    {
      userId: user?.id,
      userName: user?.name,
      userEmail: user?.email,
      roleName,
      isSuperAdmin: isSuperAdminRole(roleName),
      permissions: ((user?.role?.permissions as PermissionRecord[]) || []) as PermissionRecord[],
    },
    { status: "SUBMITTED" }
  );

  return <ShiftApprovalsClient initialData={initialData} />;
}
