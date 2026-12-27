import { Suspense } from "react";
import { Metadata } from "next";
import { Module } from "@/generated/prisma";
import { requirePermission } from "@/lib/permissions";
import { HrCombinedClient } from "@/components/hr/HrCombinedClient";

export const metadata: Metadata = {
  title: "Combined & Marking Sheet | HR & Time Office - Plexi-ERP",
  description: "Monthly 1-31 attendance matrix, Marking Sheet codes (A/B/PH/OD/ABIR/ABNOR/PM) & fractional days",
};

export const dynamic = "force-dynamic";

export default async function HrCombinedPage() {
  await requirePermission(Module.HR, "canRead");

  return (
    <Suspense fallback={<div className="py-12 text-center text-sm text-muted-foreground">Loading Combined Sheet...</div>}>
      <HrCombinedClient />
    </Suspense>
  );
}
