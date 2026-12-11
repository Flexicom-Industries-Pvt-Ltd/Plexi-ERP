import { Metadata } from "next";
import { Module } from "@/generated/prisma";
import { requirePermission } from "@/lib/permissions";
import { SystemHealthService } from "@/services/system-health.service";
import { SystemHealthClient } from "@/components/settings/SystemHealthClient";

export const metadata: Metadata = {
  title: "System Health | Flexicom ERP",
  description: "Database readiness, cron schedules, biometric devices, and runtime telemetry",
};

export const dynamic = "force-dynamic";

export default async function SystemHealthPage() {
  await requirePermission(Module.SETTINGS, "canRead");

  const initialData = await SystemHealthService.getSnapshot();

  return <SystemHealthClient initialData={initialData} />;
}
