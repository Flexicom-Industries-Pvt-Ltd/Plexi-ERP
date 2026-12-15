import { Metadata } from "next";
import { format, subDays } from "date-fns";
import { Module } from "@/generated/prisma";
import { requirePermission, getAuthenticatedUserWithRole } from "@/lib/permissions";
import { isSuperAdminRole } from "@/lib/rbac";
import { PermissionRecord } from "@/lib/rbac-modules";
import { ProductionApprovalsService } from "@/services/production-approvals.service";
import { ApprovedRegisterClient } from "@/components/production/ApprovedRegisterClient";

export const metadata: Metadata = {
  title: "Approved Register | Flexicom ERP",
  description: "Audit register of approved and locked production shift sheets across all manufacturing lines",
};

export const dynamic = "force-dynamic";

export default async function ApprovedRegisterPage() {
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
  const now = new Date();
  const dateTo = format(now, "yyyy-MM-dd");
  const dateFrom = format(subDays(now, 29), "yyyy-MM-dd");

  const initialData = await ProductionApprovalsService.listQueue(
    {
      userId: user?.id,
      userName: user?.name,
      userEmail: user?.email,
      roleName,
      isSuperAdmin: isSuperAdminRole(roleName),
      permissions: ((user?.role?.permissions as PermissionRecord[]) || []) as PermissionRecord[],
    },
    {
      status: "APPROVED",
      dateFrom,
      dateTo,
      limitPerType: 80,
    }
  );

  return (
    <ApprovedRegisterClient
      initialData={initialData}
      initialDateFrom={dateFrom}
      initialDateTo={dateTo}
    />
  );
}
