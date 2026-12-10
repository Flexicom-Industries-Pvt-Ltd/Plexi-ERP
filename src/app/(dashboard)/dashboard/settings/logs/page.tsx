import { requirePermission } from "@/lib/permissions";
import { Module } from "@/generated/prisma";
import { Metadata } from "next";
import { LogsClient } from "./logs-client";

export const metadata: Metadata = {
  title: "System Logs | Flexicom ERP",
  description: "Enterprise audit trail and system event log viewer",
};

export const dynamic = "force-dynamic";

export default async function LogsPage() {
  await requirePermission(Module.SETTINGS, "canRead");

  return <LogsClient />;
}
