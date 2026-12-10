import { Metadata } from "next";
import { Module } from "@/generated/prisma";
import { requirePermission } from "@/lib/permissions";
import { ApiDocsClient } from "./api-docs-client";

export const metadata: Metadata = {
  title: "API Documentation | Plexi-ERP",
  description: "Interactive OpenAPI reference and modular API endpoint directory for Flexicom Plexi-ERP.",
};

export const dynamic = "force-dynamic";

export default async function ApiDocsPage() {
  await requirePermission(Module.SETTINGS, "canRead");
  return <ApiDocsClient />;
}
