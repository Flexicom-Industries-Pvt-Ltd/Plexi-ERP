import { Module } from "@/generated/prisma";
import { requireModuleApiPermission } from "@/lib/api-auth";

type ConvertexAction = "canRead" | "canCreate" | "canUpdate" | "canDelete" | "canWrite";

export async function requireConvertexApiPermission(action: ConvertexAction) {
  return requireModuleApiPermission([Module.CONVERTEX, Module.PRODUCTION], action);
}
