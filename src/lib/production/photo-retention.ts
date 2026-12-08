import { db } from "@/lib/db";
import { Prisma } from "@/generated/prisma";
import { format } from "date-fns";
import path from "path";
import { readdir, stat, unlink } from "fs/promises";
import { scheduleRetentionBackground } from "@/lib/retention/schedule-background";

let lastPruneTimestamp = 0;
const PRUNE_INTERVAL_MS = 4 * 60 * 60 * 1000; // Run at most once every 4 hours per container

/**
 * Prunes evidence photos older than retentionDays (default 3 days)
 * across all production telemetry and inspection tables.
 * Setting photoUrl to null frees up database storage in Neon while preserving
 * the numerical reading, operator, and audit history.
 */
export async function pruneExpiredEvidencePhotos(retentionDays: number = 3) {
  const cutoffDate = new Date();
  cutoffDate.setDate(cutoffDate.getDate() - retentionDays);
  const cutoffDateStr = format(cutoffDate, "yyyy-MM-dd");

  try {
    const [tempResult, driveResult, rmResult, loomReadingResult, rollCuttingResult] = await Promise.all([
      // 1. Tape Plant Temperature Readings
      db.tapePlantTemperatureReading.updateMany({
        where: {
          OR: [
            { date: { lt: cutoffDateStr } },
            { createdAt: { lt: cutoffDate } },
          ],
          photoUrl: { not: null },
        },
        data: { photoUrl: null },
      }),

      // 2. Tape Plant Drive Parameters
      db.tapePlantDriveParameter.updateMany({
        where: {
          OR: [
            { date: { lt: cutoffDateStr } },
            { createdAt: { lt: cutoffDate } },
          ],
          photoUrl: { not: null },
        },
        data: { photoUrl: null },
      }),

      // 3. Tape Plant Raw Material
      db.tapePlantRawMaterial.updateMany({
        where: {
          OR: [
            { date: { lt: cutoffDateStr } },
            { createdAt: { lt: cutoffDate } },
          ],
          photoUrl: { not: null },
        },
        data: { photoUrl: null },
      }),

      // 4. Loom 2H Reading Entries (match either old sheet production date or createdAt)
      db.loomReadingEntry.updateMany({
        where: {
          OR: [
            { createdAt: { lt: cutoffDate } },
            { sheet: { date: { lt: cutoffDateStr } } },
          ],
          AND: [
            {
              OR: [
                { photoUrl: { not: null } },
                { intervalPhotos: { not: Prisma.JsonNull } },
              ],
            },
          ],
        },
        data: {
          photoUrl: null,
          intervalPhotos: Prisma.JsonNull,
        },
      }),

      // 5. Loom Roll Cutting Entries (match either old report date or createdAt)
      db.loomRollCuttingEntry.updateMany({
        where: {
          OR: [
            { createdAt: { lt: cutoffDate } },
            { report: { date: { lt: cutoffDateStr } } },
          ],
          photoUrl: { not: null },
        },
        data: { photoUrl: null },
      }),
    ]);

    const totalPruned =
      tempResult.count +
      driveResult.count +
      rmResult.count +
      loomReadingResult.count +
      rollCuttingResult.count;

    // On persistent VPS storage, also unlink expired files from public/uploads/tape-plant
    let deletedFilesCount = 0;
    try {
      const uploadDir = path.join(process.cwd(), "public", "uploads", "tape-plant");
      const files = await readdir(uploadDir);
      const cutoffMs = cutoffDate.getTime();
      for (const file of files) {
        try {
          const fullPath = path.join(uploadDir, file);
          const fileStat = await stat(fullPath);
          if (fileStat.isFile() && fileStat.mtimeMs < cutoffMs) {
            await unlink(fullPath);
            deletedFilesCount++;
          }
        } catch {
          // Ignore individual unlink failures
        }
      }
    } catch {
      // Directory does not exist on serverless/test environments
    }

    return {
      success: true,
      cutoffDate: cutoffDate.toISOString(),
      totalPruned,
      deletedFilesCount,
      details: {
        tapePlantTemperature: tempResult.count,
        tapePlantDriveParameters: driveResult.count,
        tapePlantRawMaterial: rmResult.count,
        loomReadingEntries: loomReadingResult.count,
        loomRollCutting: rollCuttingResult.count,
      },
    };
  } catch (error: any) {
    console.error("Photo retention pruning failed:", error);
    return {
      success: false,
      error: error.message || "Pruning failed",
      totalPruned: 0,
    };
  }
}

/**
 * Opportunistically triggers a background photo prune if more than 4 hours
 * have elapsed since the last prune in this runtime.
 * Uses Next.js `after()` so serverless functions finish the DB update after responding.
 */
export function triggerOpportunisticPhotoPrune() {
  const now = Date.now();
  if (now - lastPruneTimestamp < PRUNE_INTERVAL_MS) {
    return;
  }
  lastPruneTimestamp = now;

  scheduleRetentionBackground(async () => {
    try {
      const res = await pruneExpiredEvidencePhotos(3);
      if (res.totalPruned > 0) {
        console.info(`[Production Photo Retention] Pruned ${res.totalPruned} expired photos (>3 days old).`);
      }
    } catch (err) {
      console.warn("Background photo pruning encountered error:", err);
    }
  });
}
