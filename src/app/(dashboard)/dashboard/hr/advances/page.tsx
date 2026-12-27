import { Suspense } from "react";
import { Metadata } from "next";
import { Module } from "@/generated/prisma";
import { requirePermission } from "@/lib/permissions";
import { HrAdvancesClient } from "@/components/hr/HrAdvancesClient";

export const metadata: Metadata = {
  title: "Advance & Payment Requisitions | HR & Time Office - Plexi-ERP",
  description: "20% advance eligibility till cutoff, 4-stage Payment Requisition approval & Bank/Cash disbursement",
};

export const dynamic = "force-dynamic";

export default async function HrAdvancesPage() {
  await requirePermission(Module.HR, "canRead");

  return (
    <Suspense fallback={<div className="py-12 text-center text-sm text-muted-foreground">Loading Advances...</div>}>
      <HrAdvancesClient />
    </Suspense>
  );
}
