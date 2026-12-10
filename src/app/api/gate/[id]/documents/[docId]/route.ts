import { NextRequest, NextResponse } from "next/server";
import { Module } from "@/generated/prisma";
import { requireApiAuth } from "@/lib/api-auth";
import { db } from "@/lib/db";
import { logEvent } from "@/lib/logging";
import { gateEntryMatchesRouteParam } from "@/lib/gate/resolve-gate-entry";

export const dynamic = "force-dynamic";

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string; docId: string }> }) {
  const { id, docId } = await params;
  const authResult = await requireApiAuth({
    module: Module.SECURITY_GATE,
    action: "canUpdate",
  });
  if (!authResult.ok) return authResult.response;
  const { session } = authResult;

  try {
    const data = await request.json();
    const doc = await db.gateDocument.findUnique({ 
      where: { id: docId },
      select: {
        id: true,
        remarks: true,
        verifiedBy: true,
        verifiedAt: true,
        documentType: true,
        gateEntry: {
          select: { id: true, entryNumber: true },
        },
      },
    });

    if (!doc || !gateEntryMatchesRouteParam(doc.gateEntry, id)) {
      return NextResponse.json({ error: "Document not found" }, { status: 404 });
    }

    const updatedDoc = await db.gateDocument.update({
      where: { id: docId },
      data: {
        status: data.status,
        remarks: data.remarks !== undefined ? data.remarks : doc.remarks,
        verifiedBy: data.status === "VERIFIED" || data.status === "REJECTED" ? session.user.id : doc.verifiedBy,
        verifiedAt: data.status === "VERIFIED" || data.status === "REJECTED" ? new Date() : doc.verifiedAt,
      },
      include: {
        verifier: { select: { name: true, email: true } },
      },
    });

    logEvent({
      userId: session.user.id,
      module: "SECURITY_GATE",
      severity: "INFO",
      action: `Updated Gate Document Status to ${updatedDoc.status}`,
      payload: {
        id: updatedDoc.id,
        documentType: updatedDoc.documentType,
        status: updatedDoc.status,
        remarks: updatedDoc.remarks,
      },
      meta: { entryId: id, documentId: updatedDoc.id },
    }).catch(console.error);

    return NextResponse.json(updatedDoc);
  } catch (error) {
    console.error("Error updating document:", error);
    return NextResponse.json({ error: "Failed to update document" }, { status: 500 });
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; docId: string }> }
) {
  const { id, docId } = await params;
  const authResult = await requireApiAuth({
    module: Module.SECURITY_GATE,
    action: "canDelete",
  });
  if (!authResult.ok) return authResult.response;
  const { session } = authResult;

  try {
    const doc = await db.gateDocument.findUnique({
      where: { id: docId },
      include: { gateEntry: true },
    });

    if (!doc || !gateEntryMatchesRouteParam(doc.gateEntry, id)) {
      return NextResponse.json({ error: "Document not found" }, { status: 404 });
    }

    // Clean up local uploaded file if present
    if (doc.fileUrl && doc.fileUrl.startsWith("/uploads/gate-documents/")) {
      try {
        const { unlink } = await import("fs/promises");
        const path = await import("path");
        const localPath = path.join(process.cwd(), "public", doc.fileUrl);
        await unlink(localPath).catch(() => {});
      } catch (unlinkErr) {
        console.warn("Could not remove physical document file:", unlinkErr);
      }
    }

    await db.gateDocument.delete({
      where: { id: docId },
    });

    logEvent({
      userId: session.user.id,
      module: "SECURITY_GATE",
      severity: "INFO",
      action: `Deleted Gate Document (${doc.documentType})`,
      payload: { documentId: doc.id, documentType: doc.documentType },
      meta: { entryId: id, documentId: doc.id },
    }).catch(console.error);

    return NextResponse.json({ success: true, message: "Document deleted successfully" });
  } catch (error: any) {
    console.error("Error deleting document:", error);
    return NextResponse.json({ error: error.message || "Failed to delete document" }, { status: 500 });
  }
}
