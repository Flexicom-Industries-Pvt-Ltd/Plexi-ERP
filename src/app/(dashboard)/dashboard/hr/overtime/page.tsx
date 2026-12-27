import { Suspense } from "react";
import { Metadata } from "next";
import { Module } from "@/generated/prisma";
import { requirePermission } from "@/lib/permissions";
import { HrOvertimeClient } from "@/components/hr/HrOvertimeClient";

export const metadata: Metadata = {
  title: "Overtime Register | HR & Time Office - Plexi-ERP",
  description: "Daily & monthly OT tracking, DAY+NIGHT double shifts, per-hour rate & OT salary",
};

export const dynamic = "force-dynamic";

export default async function HrOvertimePage() {
  await requirePermission(Module.HR, "canRead");

  return (
    <Suspense fallback={<div className="py-12 text-center text-sm text-muted-foreground">Loading Overtime Register...</div>}>
      <HrOvertimeClient />
    </Suspense>
  );
}
