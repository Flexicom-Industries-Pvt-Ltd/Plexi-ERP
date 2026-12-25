import { redirect } from "next/navigation";
import { Module } from "@/generated/prisma";
import { requirePermission } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export default async function PartyPrintingRedirectPage() {
  await requirePermission(
    [Module.DATA_CENTRE, Module.PRINTING, Module.PRODUCTION, Module.SETTINGS],
    "canRead"
  );
  redirect("/dashboard/data-centre/parties");
}
