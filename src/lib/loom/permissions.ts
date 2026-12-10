import { Module } from "@/generated/prisma";
import { requireModuleApiPermission } from "@/lib/api-auth";

type LoomAction = "canRead" | "canCreate" | "canUpdate" | "canDelete" | "canWrite";

export async function requireLoomApiPermission(action: LoomAction) {
  return requireModuleApiPermission(Module.LOOM, action);
}
