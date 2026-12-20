import { NextRequest } from "next/server";
import { Module } from "@/generated/prisma";
import { requireApiAuth } from "@/lib/api-auth";
import { apiError, apiSuccess } from "@/lib/api-response";
import { DocumentControlService } from "@/services/document-control.service";

export async function GET(req: NextRequest) {
  const authResult = await requireApiAuth({
    module: Module.DOCUMENT_CONTROL,
    action: "canRead",
  });
  if (!authResult.ok) return authResult.response;

  try {
    const sp = req.nextUrl.searchParams;
    const result = await DocumentControlService.listDocuments({
      q: sp.get("q") || undefined,
      sourceModule: sp.get("sourceModule") || undefined,
      docType: sp.get("docType") || undefined,
      status: (sp.get("status") as "ISSUED" | "RETRACTED" | "") || undefined,
      channel: (sp.get("channel") as "PRINT" | "PDF_DOWNLOAD" | "WHATSAPP_PDF" | "") || undefined,
      shiftName: sp.get("shiftName") || undefined,
      issuedById: sp.get("issuedById") || undefined,
      dateFrom: sp.get("dateFrom") || undefined,
      dateTo: sp.get("dateTo") || undefined,
      businessDateFrom: sp.get("businessDateFrom") || undefined,
      businessDateTo: sp.get("businessDateTo") || undefined,
      page: Number(sp.get("page") || 1),
      limit: Number(sp.get("limit") || 25),
    });

    return apiSuccess(result);
  } catch (err: any) {
    console.error("[GET /api/documents] Error:", err);
    return apiError(err?.message || "Failed to fetch issued documents", 500);
  }
}
