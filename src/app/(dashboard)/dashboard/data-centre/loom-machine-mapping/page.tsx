import { redirect } from "next/navigation";
import { Module } from "@/generated/prisma";
import { requirePermission } from "@/lib/permissions";

// BUG-019: Consolidated authoritatively into Circular Loom Summary
export default async function LoomMachineMappingPage() {
  await requirePermission([Module.LOOM, Module.DATA_CENTRE], "canRead");
  redirect("/dashboard/production/loom?tab=summary");
}
