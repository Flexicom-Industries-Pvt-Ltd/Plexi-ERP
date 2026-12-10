import { Module } from "@/generated/prisma";
import { requireModuleApiPermission } from "@/lib/api-auth";

type ValvomaticAction = "canRead" | "canCreate" | "canUpdate" | "canDelete" | "canWrite";

export async function requireValvomaticApiPermission(action: ValvomaticAction) {
  return requireModuleApiPermission([Module.VALVOMATIC, Module.PRODUCTION], action);
}
