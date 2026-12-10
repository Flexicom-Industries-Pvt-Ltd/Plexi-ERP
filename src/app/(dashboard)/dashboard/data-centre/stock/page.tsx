import { Module } from "@/generated/prisma";
import { requirePermission } from "@/lib/permissions";
import { masterDataConfig } from "@/lib/config/master-data";
import { DynamicMasterTable } from "@/components/settings/DynamicMasterTable";

export const metadata = {
  title: "Stocks | Data Centre",
};

export const dynamic = "force-dynamic";

export default async function StocksPage() {
  await requirePermission(Module.DATA_CENTRE, "canRead");
  const stockConfig = masterDataConfig.stock;

  if (!stockConfig) {
    return <div>Configuration for Stocks not found.</div>;
  }

  return (
    <div className="flex-1 space-y-4 p-8 pt-6">
      <div className="flex items-center justify-between space-y-2">
        <h2 className="text-3xl font-bold tracking-tight">Data Centre</h2>
      </div>

      <div className="bg-white rounded-xl shadow-sm border border-slate-200">
        <DynamicMasterTable modelConfig={stockConfig} />
      </div>
    </div>
  );
}
