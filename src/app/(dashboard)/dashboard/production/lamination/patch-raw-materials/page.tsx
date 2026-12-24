import { Suspense } from "react";
import { requirePermission } from "@/lib/permissions";
import { Module } from "@/generated/prisma";
import { Metadata } from "next";
import { LaminationRawMaterialEntryClient } from "@/components/lamination/LaminationRawMaterialEntryClient";

export const metadata: Metadata = {
  title: "Lamination Patch Raw Material Entry | Flexicom ERP",
  description: "Shift-based patch raw material consumption tracking, recipe percentages, machine readings, and difference reconciliation",
};

export const dynamic = "force-dynamic";

export default async function LaminationPatchRawMaterialsPage() {
  try {
    await requirePermission(Module.LAMINATION, "canRead");
  } catch {
    await requirePermission(Module.PRODUCTION, "canRead");
  }

  return (
    <Suspense
      fallback={
        <div className="p-8 text-center text-slate-400">
          Loading Lamination Patch Raw Material Entry...
        </div>
      }
    >
      <LaminationRawMaterialEntryClient materialType="PATCH" />
    </Suspense>
  );
}
