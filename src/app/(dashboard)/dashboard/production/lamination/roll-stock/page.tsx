import { Suspense } from "react";
import { requirePermission } from "@/lib/permissions";
import { Module } from "@/generated/prisma";
import { Metadata } from "next";
import { LamRollStockClient } from "@/components/lamination/LamRollStockClient";

export const metadata: Metadata = {
  title: "Lam Roll Stock | Flexicom ERP",
  description: "Roll-wise and quality-wise inventory of laminated fabric rolls produced in Lamination",
};

export const dynamic = "force-dynamic";

export default async function LamRollStockPage() {
  try {
    await requirePermission(Module.LAMINATION, "canRead");
  } catch {
    await requirePermission(Module.PRODUCTION, "canRead");
  }

  return (
    <Suspense
      fallback={
        <div className="p-8 text-center text-slate-400">
          Loading Lam Roll Stock...
        </div>
      }
    >
      <LamRollStockClient />
    </Suspense>
  );
}
