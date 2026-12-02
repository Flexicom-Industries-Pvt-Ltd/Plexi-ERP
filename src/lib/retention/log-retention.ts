import { db } from "@/lib/db";
import { scheduleRetentionBackground } from "./schedule-background";

export const DEFAULT_LOG_RETENTION_DAYS = 7;
export const LOG_PRUNE_BATCH_SIZE = 1000;
export const LOG_PRUNE_MAX_BATCHES = 20;

let lastLogPruneTimestamp = 0;
const PRUNE_INTERVAL_MS = 4 * 60 * 60 * 1000; // At most once every 4 hours per runtime

export interface PruneLogsOptions {
  retentionDays?: number;
  batchSize?: number;
  maxBatches?: number;
  now?: Date;
}

export interface PruneLogsResult {
  success: boolean;
  retentionDays: number;
  cutoffDate: string;
  deletedEntries: number;
  deletedDiffs: number;
  batchesRun: number;
  hasMore: boolean;
  error?: string;
}

export function computeLogCutoffDate(
  retentionDays: number = DEFAULT_LOG_RETENTION_DAYS,
  now: Date = new Date()
): Date {
  const safeDays = Math.max(1, Math.floor(retentionDays || DEFAULT_LOG_RETENTION_DAYS));
  return new Date(now.getTime() - safeDays * 24 * 60 * 60 * 1000);
}

/**
 * Deletes expired `LogEntry` records and their child `LogDiff` records
 * (required because `LogDiff.logEntryId` does not cascade on delete)
 * in bounded, index-driven batches so serverless execution stays lock-free
 * and timeout-safe at any table scale. `AuditLog` is preserved permanently.
 */
export async function pruneExpiredLogs(
  options: PruneLogsOptions = {}
): Promise<PruneLogsResult> {
  const safeDays = Math.max(1, Math.floor(options.retentionDays ?? DEFAULT_LOG_RETENTION_DAYS));
  const batchSize = Math.max(1, Math.min(5000, options.batchSize ?? LOG_PRUNE_BATCH_SIZE));
  const maxBatches = Math.max(1, options.maxBatches ?? LOG_PRUNE_MAX_BATCHES);
  const cutoffDate = computeLogCutoffDate(safeDays, options.now);

  let deletedEntries = 0;
  let deletedDiffs = 0;
  let batchesRun = 0;
  let hasMore = false;

  try {
    for (let i = 0; i < maxBatches; i++) {
      const batchResult = await db.$transaction(async (tx) => {
        const candidates = await tx.logEntry.findMany({
          where: { timestamp: { lt: cutoffDate } },
          select: { id: true },
          orderBy: { timestamp: "asc" },
          take: batchSize,
        });

        if (candidates.length === 0) {
          return { candidateCount: 0, entriesCount: 0, diffsCount: 0 };
        }

        const ids = candidates.map((c) => c.id);
        const diffDel = await tx.logDiff.deleteMany({
          where: { logEntryId: { in: ids } },
        });
        const entryDel = await tx.logEntry.deleteMany({
          where: { id: { in: ids } },
        });

        return {
          candidateCount: candidates.length,
          entriesCount: entryDel.count,
          diffsCount: diffDel.count,
        };
      });

      if (batchResult.candidateCount === 0) {
        break;
      }

      batchesRun += 1;
      deletedEntries += batchResult.entriesCount;
      deletedDiffs += batchResult.diffsCount;

      if (batchResult.candidateCount < batchSize) {
        break;
      }

      if (i === maxBatches - 1) {
        hasMore = true;
      }
    }

    return {
      success: true,
      retentionDays: safeDays,
      cutoffDate: cutoffDate.toISOString(),
      deletedEntries,
      deletedDiffs,
      batchesRun,
      hasMore,
    };
  } catch (error: any) {
    console.error("[Log Retention] Batched log prune failed:", error);
    return {
      success: false,
      retentionDays: safeDays,
      cutoffDate: cutoffDate.toISOString(),
      deletedEntries,
      deletedDiffs,
      batchesRun,
      hasMore: false,
      error: error?.message || "Failed to prune expired logs",
    };
  }
}

/**
 * Throttled opportunistic 7-day log retention trigger backed by Next.js `after()`
 * so serverless containers complete cleanup safely after responding.
 */
export function triggerOpportunisticLogPrune(
  retentionDays: number = DEFAULT_LOG_RETENTION_DAYS
): void {
  const now = Date.now();
  if (now - lastLogPruneTimestamp < PRUNE_INTERVAL_MS) {
    return;
  }
  lastLogPruneTimestamp = now;

  scheduleRetentionBackground(async () => {
    const res = await pruneExpiredLogs({ retentionDays });
    if (res.deletedEntries > 0) {
      console.info(
        `[Log Retention] Pruned ${res.deletedEntries} LogEntry & ${res.deletedDiffs} LogDiff row(s) older than ${res.retentionDays} days.`
      );
    }
  });
}
