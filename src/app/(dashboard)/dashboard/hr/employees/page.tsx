import { Suspense } from "react";
import { Metadata } from "next";
import { Module } from "@/generated/prisma";
import { requirePermission } from "@/lib/permissions";
import { HrEmployeesClient } from "@/components/hr/HrEmployeesClient";

export const metadata: Metadata = {
  title: "Employee Master | HR & Time Office - Plexi-ERP",
  description: "Flexicom employee directory, salary rates, EPF/ESI & bank payout details",
};

export const dynamic = "force-dynamic";

export default async function HrEmployeesPage() {
  await requirePermission(Module.HR, "canRead");

  return (
    <Suspense fallback={<div className="py-12 text-center text-sm text-muted-foreground">Loading Employee Master...</div>}>
      <HrEmployeesClient />
    </Suspense>
  );
}
