import { Module } from "@/generated/prisma";
import { requirePermission } from "@/lib/permissions";
import { DeviceGovernanceClient } from "@/components/devices/DeviceGovernanceClient";

export const dynamic = "force-dynamic";

export default async function SettingsDevicesPage() {
  await requirePermission(Module.SETTINGS, "canRead");
  return <DeviceGovernanceClient />;
}
