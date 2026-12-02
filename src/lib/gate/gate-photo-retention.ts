import { db } from "@/lib/db";
import { format } from "date-fns";
import path from "path";
import { unlink } from "fs/promises";
import { scheduleRetentionBackground } from "@/lib/retention/schedule-background";

let lastGatePruneTimestamp = 0;
const PRUNE_INTERVAL_MS = 4 * 60 * 60 * 1000; // Run at most once every 4 hours per server instance

/**
 * Checks whether a stored `GateDocument.fileUrl` represents an actual uploaded file/image
 * (disk upload path, base64 data URI, or remote URL) rather than a placeholder flag.
 */
function isPrunableUploadedFile(fileUrl: string | null): boolean {
  if (!fileUrl) return false;
  const trimmed = fileUrl.trim();
  return trimmed.length > 0 && trimmed !== "local-check";
}

/**
 * Prunes all uploaded gate entry files/images older than retentionDays (default 3 days)
 * from both physical server storage and the database.
 * Preserves the document verification record, remarks, timestamps, and audit trail.
 */
export async function pruneExpiredGatePhotos(retentionDays: number = 3) {
  const cutoffDate = new Date();
  cutoffDate.setDate(cutoffDate.getDate() - retentionDays);

  try {
    const candidateDocs = await db.gateDocument.findMany({
      where: {
        createdAt: { lt: cutoffDate },
        fileUrl: { not: null },
      },
      select: {
        id: true,
        documentType: true,
        fileUrl: true,
        remarks: true,
      },
    });

    const docsToPrune = candidateDocs.filter((doc) => isPrunableUploadedFile(doc.fileUrl));

    let deletedFilesCount = 0;

    for (const doc of docsToPrune) {
      if (doc.fileUrl && doc.fileUrl.startsWith("/uploads/gate-documents/")) {
        try {
          const filePath = path.join(process.cwd(), "public", doc.fileUrl);
          await unlink(filePath).catch(() => {});
          deletedFilesCount++;
        } catch (unlinkErr) {
          console.warn(`Could not delete physical gate document file for ID ${doc.id}:`, unlinkErr);
        }
      }
    }

    if (docsToPrune.length > 0) {
      const ids = docsToPrune.map((d) => d.id);
      await db.gateDocument.updateMany({
        where: { id: { in: ids } },
        data: {
          fileUrl: null,
        },
      });
    }

    return {
      success: true,
      totalPruned: docsToPrune.length,
      deletedFilesCount,
      cutoffDate: format(cutoffDate, "yyyy-MM-dd HH:mm:ss"),
    };
  } catch (error: any) {
    console.error("Failed to prune expired gate photos:", error);
    return {
      success: false,
      totalPruned: 0,
      deletedFilesCount: 0,
      error: error.message,
    };
  }
}

/**
 * Non-blocking opportunistic trigger for gate photo pruning.
 * Uses Next.js `after()` so serverless runtimes complete the prune after responding,
 * throttled to at most once every 4 hours per container.
 */
export function triggerOpportunisticGatePhotoPrune(): void {
  const now = Date.now();
  if (now - lastGatePruneTimestamp < PRUNE_INTERVAL_MS) {
    return;
  }
  lastGatePruneTimestamp = now;

  scheduleRetentionBackground(async () => {
    try {
      const res = await pruneExpiredGatePhotos(3);
      if (res.totalPruned > 0) {
        console.info(`[Gate Photo Retention] Pruned ${res.totalPruned} expired uploads (>3 days old).`);
      }
    } catch (err) {
      console.warn("[Gate Photo Retention] Opportunistic prune error:", err);
    }
  });
}
