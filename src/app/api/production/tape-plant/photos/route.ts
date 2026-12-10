import { NextRequest, NextResponse } from "next/server";
import { Module } from "@/generated/prisma";
import { isSuperAdminRole, requireApiAuth } from "@/lib/api-auth";
import path from "path";
import { writeFile, mkdir } from "fs/promises";
import { randomUUID } from "crypto";
import { triggerOpportunisticPhotoPrune } from "@/lib/production/photo-retention";

export async function POST(request: NextRequest) {
  const authResult = await requireApiAuth({
    module: [Module.TAPE_PLANT, Module.PRODUCTION],
    action: "canWrite",
  });
  if (!authResult.ok) return authResult.response;

  const user = authResult.user as any;
  const isSuperAdmin = isSuperAdminRole(user.role);
  const canUpload = Boolean(user.canUploadPhoto);
  const canCapture = user.canCapturePhoto !== undefined ? Boolean(user.canCapturePhoto) : true;
  if (!isSuperAdmin && !canUpload && !canCapture) {
    return NextResponse.json(
      { error: "Forbidden: Your role has no photo capture or upload permissions" },
      { status: 403 }
    );
  }

  // Trigger non-blocking opportunistic cleanup of expired photos (> 3 days old)
  triggerOpportunisticPhotoPrune();

  try {
    const formData = await request.formData();
    const file = formData.get("file") as File | null;
    const base64Data = formData.get("base64") as string | null;

    if (!file && !base64Data) {
      return NextResponse.json({ error: "No image file or camera capture provided" }, { status: 400 });
    }

    const uploadDir = path.join(process.cwd(), "public", "uploads", "tape-plant");
    await mkdir(uploadDir, { recursive: true });

    let fileName = "";
    let buffer: Buffer;

    if (file) {
      const bytes = await file.arrayBuffer();
      buffer = Buffer.from(bytes);
      const ext = path.extname(file.name) || ".jpg";
      fileName = `telemetry-${Date.now()}-${randomUUID().slice(0, 8)}${ext}`;
    } else if (base64Data) {
      const matches = base64Data.match(/^data:([A-Za-z-+\/]+);base64,(.+)$/);
      if (!matches || matches.length !== 3) {
        return NextResponse.json({ error: "Invalid base64 image data" }, { status: 400 });
      }
      buffer = Buffer.from(matches[2], "base64");
      fileName = `camera-capture-${Date.now()}-${randomUUID().slice(0, 8)}.jpg`;
    } else {
      return NextResponse.json({ error: "Unsupported image payload" }, { status: 400 });
    }

    let photoUrl = "";
    try {
      const uploadDir = path.join(process.cwd(), "public", "uploads", "tape-plant");
      await mkdir(uploadDir, { recursive: true });
      const filePath = path.join(uploadDir, fileName);
      await writeFile(filePath, buffer);
      photoUrl = `/uploads/tape-plant/${fileName}`;
    } catch (fsErr) {
      console.warn("Filesystem write skipped (running on serverless/read-only environment):", fsErr);
      const mime = file?.type || "image/jpeg";
      photoUrl = `data:${mime};base64,${buffer.toString("base64")}`;
    }

    return NextResponse.json({
      success: true,
      photoUrl,
      fileName,
    });
  } catch (error: any) {
    console.error("Tape Plant photo upload error:", error);
    return NextResponse.json({ error: error.message || "Failed to upload photo" }, { status: 500 });
  }
}
