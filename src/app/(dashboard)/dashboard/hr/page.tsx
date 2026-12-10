import { Suspense } from "react";
import { Metadata } from "next";
import { Module } from "@/generated/prisma";
import { requirePermission } from "@/lib/permissions";
import { HRAttendanceClient } from "@/components/hr/HRAttendanceClient";

export const metadata: Metadata = {
  title: "HR & Attendance | Time Office - Plexi-ERP",
  description: "Biometric attendance, shift schedules, and workforce headcount",
};

export const dynamic = "force-dynamic";

export default async function HRAttendancePage() {
  await requirePermission(Module.HR, "canRead");

  return (
    <Suspense
      fallback={
        <div className="py-12 text-center text-sm text-muted-foreground">
          Loading HR &amp; Attendance...
        </div>
      }
    >
      <HRAttendanceClient />
    </Suspense>
  );
}
