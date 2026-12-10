import { Module } from "@/generated/prisma";
import { requireModuleApiPermission } from "@/lib/api-auth";

type LaminationAction = "canRead" | "canCreate" | "canUpdate" | "canDelete" | "canWrite";

export async function requireLaminationApiPermission(action: LaminationAction) {
  return requireModuleApiPermission([Module.LAMINATION, Module.PRODUCTION], action);
}
