import { Suspense } from "react";
import { requirePermission } from "@/lib/permissions";
import { Module } from "@/generated/prisma";
import { Metadata } from "next";
import { PrintedRollStockClient } from "@/components/printing/PrintedRollStockClient";

export const metadata: Metadata = {
  title: "Printed Roll Stock | Flexicom ERP",
  description:
    "Roll-wise and quality-wise inventory of printed fabric rolls with LAM vs UNLAM stock origin tracking",
};

export const dynamic = "force-dynamic";

export default async function PrintedRollStockPage() {
  try {
    await requirePermission(Module.PRINTING, "canRead");
  } catch {
    await requirePermission(Module.PRODUCTION, "canRead");
  }

  return (
    <Suspense
      fallback={
        <div className="p-8 text-center text-slate-400">
          Loading Printed Roll Stock...
        </div>
      }
    >
      <PrintedRollStockClient />
    </Suspense>
  );
}
