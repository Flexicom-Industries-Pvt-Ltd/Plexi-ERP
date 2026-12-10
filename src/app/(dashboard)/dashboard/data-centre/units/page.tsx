import { Module } from "@/generated/prisma";
import { requirePermission } from "@/lib/permissions";
import { masterDataConfig } from "@/lib/config/master-data";
import { DynamicMasterTable } from "@/components/settings/DynamicMasterTable";

export const metadata = {
  title: "Units | Data Centre",
};

export const dynamic = "force-dynamic";

export default async function UnitsPage() {
  await requirePermission([Module.DATA_CENTRE, Module.INVENTORY], "canRead");
  const unitsConfig = masterDataConfig.unitOfMeasurement;

  if (!unitsConfig) {
    return <div>Configuration for Units not found.</div>;
  }

  return (
    <div className="flex-1 space-y-4 p-8 pt-6">
      <div className="flex items-center justify-between space-y-2">
        <h2 className="text-3xl font-bold tracking-tight">Data Centre</h2>
      </div>

      <div className="bg-white rounded-xl shadow-sm border border-slate-200">
        <DynamicMasterTable modelConfig={unitsConfig} />
      </div>
    </div>
  );
}
