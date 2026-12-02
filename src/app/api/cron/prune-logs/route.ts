import { NextResponse } from "next/server";
import { verifyCronRequest } from "@/lib/cron-auth";
import { DEFAULT_LOG_RETENTION_DAYS, pruneExpiredLogs } from "@/lib/retention/log-retention";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  // Fail-closed authorization: requires valid CRON_SECRET Bearer header
  const authCheck = verifyCronRequest(request);
  if (!authCheck.ok) return authCheck.response;

  const url = new URL(request.url);
  const daysParam = Number(url.searchParams.get("days"));
  const retentionDays =
    Number.isFinite(daysParam) && daysParam >= 1 ? Math.floor(daysParam) : DEFAULT_LOG_RETENTION_DAYS;

  const result = await pruneExpiredLogs({ retentionDays });
  if (!result.success) {
    return NextResponse.json(
      { error: result.error || "Failed to prune logs" },
      { status: 500 }
    );
  }

  return NextResponse.json({
    success: true,
    message: `Pruned ${result.deletedEntries} log entries and ${result.deletedDiffs} diff rows older than ${result.retentionDays} days.`,
    prunedBefore: result.cutoffDate,
    retentionDays: result.retentionDays,
    deletedEntries: result.deletedEntries,
    deletedDiffs: result.deletedDiffs,
    batchesRun: result.batchesRun,
    hasMore: result.hasMore,
  });
}
