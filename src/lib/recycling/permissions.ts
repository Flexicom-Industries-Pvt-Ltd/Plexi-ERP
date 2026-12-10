import { Module } from "@/generated/prisma";
import { requireModuleApiPermission } from "@/lib/api-auth";

type RecyclingAction = "canRead" | "canCreate" | "canUpdate" | "canDelete" | "canWrite";

export async function requireRecyclingApiPermission(action: RecyclingAction) {
  return requireModuleApiPermission([Module.RECYCLING_PLANT, Module.PRODUCTION], action);
}
