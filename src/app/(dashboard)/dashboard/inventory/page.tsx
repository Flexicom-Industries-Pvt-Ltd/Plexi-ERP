import { redirect } from "next/navigation";
import { Module } from "@/generated/prisma";
import { requirePermission } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export default async function InventoryRootPage() {
  await requirePermission(Module.INVENTORY, "canRead");
  redirect("/dashboard/inventory/items");
}
