import { Suspense } from "react";
import { requirePermission } from "@/lib/permissions";
import { Module } from "@/generated/prisma";
import { Metadata } from "next";
import { ConversionProductionStockClient } from "@/components/production/ConversionProductionStockClient";

export const metadata: Metadata = {
  title: "Convertex Production Stock | Flexicom ERP",
  description:
    "Quality-wise and party-wise Convertex finished bag production stock in pieces and kg",
};

export const dynamic = "force-dynamic";

export default async function ConvertexProductionStockPage() {
  try {
    await requirePermission(Module.CONVERTEX, "canRead");
  } catch {
    await requirePermission(Module.PRODUCTION, "canRead");
  }

  return (
    <Suspense
      fallback={
        <div className="p-8 text-center text-slate-400">
          Loading Convertex Production Stock...
        </div>
      }
    >
      <ConversionProductionStockClient division="CONVERTEX" />
    </Suspense>
  );
}
