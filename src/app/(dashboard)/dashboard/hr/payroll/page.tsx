import { Suspense } from "react";
import { Metadata } from "next";
import { Module } from "@/generated/prisma";
import { requirePermission } from "@/lib/permissions";
import { HrPayrollClient } from "@/components/hr/HrPayrollClient";

export const metadata: Metadata = {
  title: "Monthly Payroll | HR & Time Office - Plexi-ERP",
  description: "Combined monthly salary sheet, OT, PF/ESI, Advance recovery, Mess & Bank/Cash disbursement",
};

export const dynamic = "force-dynamic";

export default async function HrPayrollPage() {
  await requirePermission(Module.HR, "canRead");

  return (
    <Suspense fallback={<div className="py-12 text-center text-sm text-muted-foreground">Loading Monthly Payroll...</div>}>
      <HrPayrollClient />
    </Suspense>
  );
}
