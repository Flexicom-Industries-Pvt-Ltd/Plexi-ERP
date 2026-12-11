import { Module } from "@/generated/prisma";
import { requireModuleApiPermission } from "@/lib/api-auth";

type TapePlantAction = "canRead" | "canCreate" | "canUpdate" | "canDelete" | "canWrite";

export async function requireTapePlantApiPermission(action: TapePlantAction) {
  return requireModuleApiPermission([Module.TAPE_PLANT, Module.PRODUCTION], action);
}
