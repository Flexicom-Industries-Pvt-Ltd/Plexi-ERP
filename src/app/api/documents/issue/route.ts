import { NextRequest } from "next/server";
import { Module } from "@/generated/prisma";
import { requireApiAuth, isSuperAdminRole } from "@/lib/api-auth";
import { apiError, apiSuccess } from "@/lib/api-response";
import { DocumentControlService } from "@/services/document-control.service";
import { z } from "zod";

const IssueDocumentSchema = z.object({
  baseRef: z.string().min(1).max(120),
  sourceModule: z.string().min(1).max(60),
  docType: z.string().min(1).max(80),
  title: z.string().min(1).max(180),
  channel: z.enum(["PRINT", "PDF_DOWNLOAD", "WHATSAPP_PDF"]).optional().default("PRINT"),
  businessDate: z.string().max(30).nullable().optional(),
  shiftName: z.string().max(60).nullable().optional(),
  machineNo: z.string().max(60).nullable().optional(),
  referenceTag: z.string().max(120).nullable().optional(),
  sourceEntityId: z.string().max(100).nullable().optional(),
  sourceUrl: z.string().max(300).nullable().optional(),
  summarySnapshot: z.record(z.string(), z.unknown()).nullable().optional(),
  documentHtml: z.string().max(3_500_000).nullable().optional(),
});

function resolveAllowedSourceModules(sourceModule: string): Module[] {
  switch (sourceModule.toUpperCase()) {
    case "SECURITY_GATE":
      return [Module.SECURITY_GATE, Module.DOCUMENT_CONTROL];
    case "TAPE_PLANT":
      return [Module.TAPE_PLANT, Module.PRODUCTION, Module.DOCUMENT_CONTROL];
    case "LOOM":
      return [Module.LOOM, Module.PRODUCTION, Module.DOCUMENT_CONTROL];
    case "LAMINATION":
      return [Module.LAMINATION, Module.PRODUCTION, Module.DOCUMENT_CONTROL];
    case "PRINTING":
      return [Module.PRINTING, Module.PRODUCTION, Module.DOCUMENT_CONTROL];
    case "CONVERTEX":
      return [Module.CONVERTEX, Module.PRODUCTION, Module.DOCUMENT_CONTROL];
    case "VALVOMATIC":
      return [Module.VALVOMATIC, Module.PRODUCTION, Module.DOCUMENT_CONTROL];
    case "RECYCLING_PLANT":
      return [Module.RECYCLING_PLANT, Module.PRODUCTION, Module.DOCUMENT_CONTROL];
    case "PRODUCTION":
    default:
      return [
        Module.PRODUCTION,
        Module.LOOM,
        Module.LAMINATION,
        Module.PRINTING,
        Module.CONVERTEX,
        Module.VALVOMATIC,
        Module.TAPE_PLANT,
        Module.RECYCLING_PLANT,
        Module.DOCUMENT_CONTROL,
      ];
  }
}

export async function POST(req: NextRequest) {
  const authResult = await requireApiAuth();
  if (!authResult.ok) return authResult.response;

  try {
    const raw = await req.json();
    const parsed = IssueDocumentSchema.safeParse(raw);
    if (!parsed.success) {
      return apiError("Invalid document issuance payload", 400);
    }

    const user = authResult.user as any;
    const roleName = user.role || user.roleName;
    if (!isSuperAdminRole(roleName)) {
      const allowedModules = resolveAllowedSourceModules(parsed.data.sourceModule);
      const permissions = (user.permissions as Array<{ module: string; canRead?: boolean; canCreate?: boolean; canUpdate?: boolean }>) || [];
      const hasAccess = allowedModules.some((mod) =>
        permissions.some(
          (p) =>
            (p.module === mod || p.module === "ALL") &&
            Boolean(p.canRead || p.canCreate || p.canUpdate)
        )
      );
      if (!hasAccess) {
        return apiError("Forbidden: Insufficient permissions to issue document for this module", 403);
      }
    }

    const forwardedFor = req.headers.get("x-forwarded-for");
    const ip = forwardedFor?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || null;

    const issued = await DocumentControlService.issueDocument({
      ...parsed.data,
      issuedById: user.id || null,
      issuedByName: user.name || user.email || "ERP User",
      issuedByIp: ip,
    });

    return apiSuccess(issued, { status: 201 });
  } catch (err: any) {
    console.error("[POST /api/documents/issue] Error:", err);
    return apiError(err?.message || "Failed to register issued document", 500);
  }
}
