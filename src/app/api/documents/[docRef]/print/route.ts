import { NextRequest } from "next/server";
import { Module } from "@/generated/prisma";
import { requireApiAuth } from "@/lib/api-auth";
import { apiError, apiSuccess } from "@/lib/api-response";
import { DocumentControlService } from "@/services/document-control.service";

export async function GET(
  req: NextRequest,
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
    const printable = await DocumentControlService.getPrintableDocumentByRef(decodedRef, {
      origin: req.nextUrl.origin,
      actorId: (authResult.user as { id?: string } | null)?.id ?? null,
    });

    if (!printable) {
      return apiError("Document not found", 404);
    }

    return apiSuccess(printable);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to prepare printable document";
    return apiError(message, 500);
  }
}
