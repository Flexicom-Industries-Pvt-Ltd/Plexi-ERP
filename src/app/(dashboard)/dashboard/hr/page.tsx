import { Suspense } from "react";
import { Metadata } from "next";
import { HRAttendanceClient } from "@/components/hr/HRAttendanceClient";

export const metadata: Metadata = {
  title: "HR & Attendance | Time Office - Plexi-ERP",
  description: "Biometric attendance, shift schedules, and workforce headcount",
};

export default function HRAttendancePage() {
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
