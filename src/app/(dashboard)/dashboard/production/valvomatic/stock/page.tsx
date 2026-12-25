import { Suspense } from "react";
import { requirePermission } from "@/lib/permissions";
import { Module } from "@/generated/prisma";
import { Metadata } from "next";
import { ConversionProductionStockClient } from "@/components/production/ConversionProductionStockClient";

export const metadata: Metadata = {
  title: "Valvomatic Production Stock | Flexicom ERP",
  description:
    "Quality-wise and party-wise Valvomatic finished bag production stock in pieces and kg",
};

export const dynamic = "force-dynamic";

export default async function ValvomaticProductionStockPage() {
  try {
    await requirePermission(Module.VALVOMATIC, "canRead");
  } catch {
    await requirePermission(Module.PRODUCTION, "canRead");
  }

  return (
    <Suspense
      fallback={
        <div className="p-8 text-center text-slate-400">
          Loading Valvomatic Production Stock...
        </div>
      }
    >
      <ConversionProductionStockClient division="VALVOMATIC" />
    </Suspense>
  );
}
