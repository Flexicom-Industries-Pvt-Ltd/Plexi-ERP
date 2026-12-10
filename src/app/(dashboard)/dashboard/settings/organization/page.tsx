import { db } from "@/lib/db";
import { OrganizationClient } from "./organization-client";
import { requirePermission } from "@/lib/permissions";
import { Module } from "@/generated/prisma";
import { Metadata } from "next";

export const metadata: Metadata = {
  title: "Organization Settings | Plexi-ERP",
};

export const dynamic = "force-dynamic";

export default async function OrganizationSettingsPage() {
  await requirePermission(Module.SETTINGS, "canRead");

  return <OrganizationClient />;
}
