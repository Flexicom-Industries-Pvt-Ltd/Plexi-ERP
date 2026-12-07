import { Metadata } from "next";
import { Module } from "@/generated/prisma";
import { requirePermission, getAuthenticatedUserWithRole } from "@/lib/permissions";
import { isSuperAdminRole } from "@/lib/rbac";
import { DocumentControlService } from "@/services/document-control.service";
import {
  DocumentControlClient,
  DocumentListPayload,
} from "@/components/document-control/DocumentControlClient";

export const metadata: Metadata = {
  title: "Document Control — Issued Register | Flexicom ERP",
  description:
    "Search, verify, reprint, and retract controlled documents issued across all factory modules.",
};

export const dynamic = "force-dynamic";

export default async function DocumentControlPage({
  searchParams,
}: {
  searchParams: Promise<{ ref?: string }>;
}) {
  await requirePermission(Module.DOCUMENT_CONTROL, "canRead");
  const resolvedSearchParams = await searchParams;
  const initialRef = resolvedSearchParams?.ref?.trim() || null;

  const user = await getAuthenticatedUserWithRole();
  const isSuperAdmin = isSuperAdminRole(user?.role?.name);
  const perms = (user?.role?.permissions as Array<{ module: string; canUpdate?: boolean; canDelete?: boolean }>) || [];
  const docPerm = perms.find(
    (p) => p.module === Module.DOCUMENT_CONTROL || p.module === "ALL"
  );
  const canRetract =
    isSuperAdmin || Boolean(docPerm?.canUpdate || docPerm?.canDelete);

  const initialRaw = await DocumentControlService.listDocuments({
    q: initialRef || undefined,
    page: 1,
    limit: 25,
  });

  const initialData: DocumentListPayload = {
    ...initialRaw,
    items: initialRaw.items.map((item) => ({
      ...item,
      summarySnapshot:
        item.summarySnapshot &&
        typeof item.summarySnapshot === "object" &&
        !Array.isArray(item.summarySnapshot)
          ? (item.summarySnapshot as Record<string, unknown>)
          : null,
      issuedAt: item.issuedAt.toISOString(),
      retractedAt: item.retractedAt ? item.retractedAt.toISOString() : null,
    })),
  };

  return (
    <DocumentControlClient
      initialData={initialData}
      canRetract={canRetract}
      initialRef={initialRef}
    />
  );
}
