import { NextRequest } from "next/server";
import { Module } from "@/generated/prisma";
import { requireApiAuth } from "@/lib/api-auth";
import { apiError, apiSuccess } from "@/lib/api-response";
import { DocumentControlService } from "@/services/document-control.service";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ docRef: string }> }
) {
  const authResult = await requireApiAuth({
    module: Module.DOCUMENT_CONTROL,
    action: "canRead",
  });
  if (!authResult.ok) return authResult.response;

  try {
    const { docRef } = await context.params;
    const decodedRef = decodeURIComponent(docRef);
    const result = await DocumentControlService.getDocumentByRef(decodedRef);
    if (!result) {
      return apiError("Issued document not found", 404);
    }
    return apiSuccess(result);
  } catch (err: any) {
    console.error("[GET /api/documents/[docRef]] Error:", err);
    return apiError(err?.message || "Failed to inspect document", 500);
  }
}
