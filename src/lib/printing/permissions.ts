import { Module } from "@/generated/prisma";
import { requireModuleApiPermission } from "@/lib/api-auth";

type PrintingAction = "canRead" | "canCreate" | "canUpdate" | "canDelete" | "canWrite";

export async function requirePrintingApiPermission(action: PrintingAction) {
  return requireModuleApiPermission([Module.PRINTING, Module.PRODUCTION], action);
}
