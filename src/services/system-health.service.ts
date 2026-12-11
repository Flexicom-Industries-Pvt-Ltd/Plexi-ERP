import { db } from "@/lib/db";
import cache from "@/lib/cache";
import { MailService } from "@/services/mail.service";
import { fetchNeonStorageTelemetry } from "@/lib/telemetry/neon-storage";
import {
  DEFAULT_LOG_RETENTION_DAYS,
  pruneExpiredLogs,
} from "@/lib/retention/log-retention";
import { pruneExpiredEvidencePhotos } from "@/lib/production/photo-retention";
import { pruneExpiredGatePhotos } from "@/lib/gate/gate-photo-retention";
import { logAudit } from "@/lib/audit-logger";
import { logEvent } from "@/lib/logging";
import { Module } from "@/generated/prisma";

export type MaintenanceAction = "CLEAR_CACHE" | "PRUNE_LOGS" | "PRUNE_PHOTOS";

export interface SystemHealthSnapshot {
  generatedAt: string;
  overallStatus: "HEALTHY" | "DEGRADED" | "CRITICAL";
  database: {
    status: "UP" | "DOWN";
    latencyMs: number;
    error?: string;
  };
  cache: {
    status: "UP";
    entries: number;
    maxCapacity: number;
  };
  runtime: {
    nodeVersion: string;
    environment: string;
    uptimeSeconds: number;
    rssMb: number;
    heapUsedMb: number;
  };
  smtp: {
    enabled: boolean;
    configured: boolean;
    host: string;
    port: number;
    fromEmail: string;
    supportEmailConfigured: boolean;
  };
  cron: {
    secretConfigured: boolean;
    schedules: Array<{
      id: string;
      name: string;
      path: string;
      schedule: string;
      description: string;
      actionKey?: MaintenanceAction;
    }>;
  };
  biometrics: {
    totalDevices: number;
    onlineDevices: number;
    pendingCommands: number;
    failedCommands24h: number;
    devices: Array<{
      id: string;
      name: string;
      serialNumber: string;
      location: string | null;
      status: string;
      userCount: number;
      lastConnected: string | null;
      lastLogAt: string | null;
    }>;
  };
  jobs: {
    summary: {
      pending: number;
      processing: number;
      completed24h: number;
      failed24h: number;
    };
    recent: Array<{
      id: string;
      type: string;
      status: string;
      progress: number;
      error: string | null;
      createdAt: string;
      completedAt: string | null;
    }>;
  };
  storage: {
    databaseSizeMB: number;
    totalRows: number;
    expiredMediaMB: number;
    expiredMediaCount: number;
  } | null;
  errors24h: number;
  recentErrors: Array<{
    id: string;
    timestamp: string;
    module: string;
    severity: string;
    action: string;
    statusCode: number | null;
    url: string | null;
    correlationId: string;
  }>;
}

export interface MaintenanceActionResult {
  action: MaintenanceAction;
  message: string;
  durationMs: number;
  details: Record<string, unknown>;
}

const CRON_MANIFEST: SystemHealthSnapshot["cron"]["schedules"] = [
  {
    id: "prune-photos",
    name: "Evidence & Gate Photo Purge",
    path: "/api/cron/prune-photos",
    schedule: "0 2 * * * (Daily 02:00 UTC)",
    description: "Clears gate and production evidence photos older than 3 days.",
    actionKey: "PRUNE_PHOTOS",
  },
  {
    id: "prune-logs",
    name: "Audit & Telemetry Retention",
    path: "/api/cron/prune-logs",
    schedule: "0 3 * * * (Daily 03:00 UTC)",
    description: "Prunes LogEntry and LogDiff rows older than retention policy.",
    actionKey: "PRUNE_LOGS",
  },
  {
    id: "biometric-sync",
    name: "TimeWatch Biometric Sync",
    path: "/api/cron/biometric-sync",
    schedule: "On-demand / Poller",
    description: "Pulls daily biometric punches and updates shift attendance rollups.",
  },
  {
    id: "shift-digest",
    name: "Shift Production Digest",
    path: "/api/cron/shift-digest",
    schedule: "Shift end trigger",
    description: "Compiles cross-line shift production & wastage summary digests.",
  },
];

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export class SystemHealthService {
  static async getSnapshot(): Promise<SystemHealthSnapshot> {
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);

    let dbStatus: "UP" | "DOWN" = "DOWN";
    let dbLatencyMs = 0;
    let dbError: string | undefined;

    try {
      const t0 = Date.now();
      await db.$queryRaw`SELECT 1`;
      dbLatencyMs = Date.now() - t0;
      dbStatus = "UP";
    } catch (err: any) {
      dbStatus = "DOWN";
      dbError = err?.message || "Database probe failed";
    }

    const [
      smtpRes,
      devicesRes,
      pendingCmdRes,
      failedCmdRes,
      recentJobsRes,
      jobCountsRes,
      errorsCountRes,
      recentErrorsRes,
      storageRes,
    ] = await Promise.allSettled([
      MailService.getPublicSettings(),
      db.biometricDevice.findMany({
        where: { isActive: true },
        orderBy: { name: "asc" },
        select: {
          id: true,
          name: true,
          serialNumber: true,
          location: true,
          status: true,
          userCount: true,
          lastConnected: true,
          lastLogAt: true,
        },
      }),
      db.biometricCommand.count({
        where: { status: { in: ["PENDING", "PROCESSING"] } },
      }),
      db.biometricCommand.count({
        where: { status: "FAILED", createdAt: { gte: since24h } },
      }),
      db.backgroundJobRecord.findMany({
        orderBy: { createdAt: "desc" },
        take: 12,
        select: {
          id: true,
          type: true,
          status: true,
          progress: true,
          error: true,
          createdAt: true,
          completedAt: true,
        },
      }),
      Promise.all([
        db.backgroundJobRecord.count({ where: { status: "PENDING" } }),
        db.backgroundJobRecord.count({ where: { status: "PROCESSING" } }),
        db.backgroundJobRecord.count({
          where: { status: "COMPLETED", createdAt: { gte: since24h } },
        }),
        db.backgroundJobRecord.count({
          where: { status: "FAILED", createdAt: { gte: since24h } },
        }),
      ]),
      db.logEntry.count({
        where: {
          severity: { in: ["ERROR", "CRITICAL", "SECURITY"] },
          timestamp: { gte: since24h },
        },
      }),
      db.logEntry.findMany({
        where: { severity: { in: ["ERROR", "CRITICAL", "SECURITY"] } },
        orderBy: { timestamp: "desc" },
        take: 12,
        select: {
          id: true,
          timestamp: true,
          module: true,
          severity: true,
          action: true,
          statusCode: true,
          url: true,
          correlationId: true,
        },
      }),
      fetchNeonStorageTelemetry(),
    ]);

    const cacheStats = cache.getStats();
    const mem = process.memoryUsage();
    const smtpVal = smtpRes.status === "fulfilled" ? smtpRes.value : null;
    const devices = devicesRes.status === "fulfilled" ? devicesRes.value : [];
    const onlineDevices = devices.filter(
      (d) => d.status?.toUpperCase() === "ONLINE"
    ).length;
    const pendingCommands =
      pendingCmdRes.status === "fulfilled" ? pendingCmdRes.value : 0;
    const failedCommands24h =
      failedCmdRes.status === "fulfilled" ? failedCmdRes.value : 0;

    const recentJobs =
      recentJobsRes.status === "fulfilled" ? recentJobsRes.value : [];
    const [pendingJobs, processingJobs, completedJobs24h, failedJobs24h] =
      jobCountsRes.status === "fulfilled" ? jobCountsRes.value : [0, 0, 0, 0];

    const errors24h =
      errorsCountRes.status === "fulfilled" ? errorsCountRes.value : 0;
    const recentErrors =
      recentErrorsRes.status === "fulfilled" ? recentErrorsRes.value : [];

    const storageVal =
      storageRes.status === "fulfilled" ? storageRes.value : null;

    let overallStatus: SystemHealthSnapshot["overallStatus"] = "HEALTHY";
    if (dbStatus === "DOWN") {
      overallStatus = "CRITICAL";
    } else if (
      failedJobs24h > 0 ||
      failedCommands24h > 0 ||
      errors24h >= 10 ||
      (devices.length > 0 && onlineDevices === 0)
    ) {
      overallStatus = "DEGRADED";
    }

    return {
      generatedAt: new Date().toISOString(),
      overallStatus,
      database: {
        status: dbStatus,
        latencyMs: dbLatencyMs,
        ...(dbError ? { error: dbError } : {}),
      },
      cache: {
        status: "UP",
        entries: cacheStats.size,
        maxCapacity: cacheStats.maxEntries,
      },
      runtime: {
        nodeVersion: process.version,
        environment: process.env.NODE_ENV || "development",
        uptimeSeconds: Math.floor(process.uptime()),
        rssMb: round1(mem.rss / (1024 * 1024)),
        heapUsedMb: round1(mem.heapUsed / (1024 * 1024)),
      },
      smtp: {
        enabled: Boolean(smtpVal?.enabled),
        configured: Boolean(smtpVal?.host && smtpVal?.user && smtpVal?.hasPassword),
        host: smtpVal?.host || "",
        port: smtpVal?.port || 587,
        fromEmail: smtpVal?.fromEmail || "",
        supportEmailConfigured: Boolean(smtpVal?.supportEmail),
      },
      cron: {
        secretConfigured: Boolean(process.env.CRON_SECRET),
        schedules: CRON_MANIFEST,
      },
      biometrics: {
        totalDevices: devices.length,
        onlineDevices,
        pendingCommands,
        failedCommands24h,
        devices: devices.map((d) => ({
          id: d.id,
          name: d.name,
          serialNumber: d.serialNumber,
          location: d.location,
          status: d.status,
          userCount: d.userCount,
          lastConnected: d.lastConnected ? d.lastConnected.toISOString() : null,
          lastLogAt: d.lastLogAt ? d.lastLogAt.toISOString() : null,
        })),
      },
      jobs: {
        summary: {
          pending: pendingJobs,
          processing: processingJobs,
          completed24h: completedJobs24h,
          failed24h: failedJobs24h,
        },
        recent: recentJobs.map((j) => ({
          id: j.id,
          type: j.type,
          status: j.status,
          progress: j.progress,
          error: j.error,
          createdAt: j.createdAt.toISOString(),
          completedAt: j.completedAt ? j.completedAt.toISOString() : null,
        })),
      },
      storage: storageVal
        ? {
            databaseSizeMB: storageVal.totalDatabaseMB,
            totalRows: storageVal.totalRows,
            expiredMediaMB: storageVal.mediaStorage.totalExpiredMB,
            expiredMediaCount:
              storageVal.mediaStorage.gateExpiredCount +
              storageVal.mediaStorage.productionExpiredCount,
          }
        : null,
      errors24h,
      recentErrors: recentErrors.map((e) => ({
        id: e.id,
        timestamp: e.timestamp.toISOString(),
        module: e.module,
        severity: e.severity,
        action: e.action,
        statusCode: e.statusCode,
        url: e.url,
        correlationId: e.correlationId,
      })),
    };
  }

  static async runMaintenanceAction(
    action: MaintenanceAction,
    actor: { userId?: string; ip?: string | null; userAgent?: string | null }
  ): Promise<MaintenanceActionResult> {
    const startedAt = Date.now();
    let message = "";
    let details: Record<string, unknown> = {};

    if (action === "CLEAR_CACHE") {
      const before = cache.getStats().size;
      await cache.clear();
      details = { clearedEntries: before };
      message = `Cleared ${before} cached server entries.`;
    } else if (action === "PRUNE_LOGS") {
      const result = await pruneExpiredLogs({
        retentionDays: DEFAULT_LOG_RETENTION_DAYS,
      });
      if (!result.success) {
        throw new Error(result.error || "Failed to prune expired logs");
      }
      details = {
        deletedEntries: result.deletedEntries,
        deletedDiffs: result.deletedDiffs,
        retentionDays: result.retentionDays,
      };
      message = `Pruned ${result.deletedEntries} expired log entries and ${result.deletedDiffs} diff rows.`;
    } else if (action === "PRUNE_PHOTOS") {
      const [productionResult, gateResult] = await Promise.all([
        pruneExpiredEvidencePhotos(3),
        pruneExpiredGatePhotos(3),
      ]);
      const totalPruned =
        (productionResult.totalPruned || 0) + (gateResult.totalPruned || 0);
      details = {
        totalPruned,
        productionPruned: productionResult.totalPruned || 0,
        gatePruned: gateResult.totalPruned || 0,
      };
      message = `Pruned ${totalPruned} expired photos (${productionResult.totalPruned || 0} production, ${gateResult.totalPruned || 0} gate).`;
    }

    const durationMs = Date.now() - startedAt;

    await Promise.all([
      logAudit({
        action: `SYSTEM_HEALTH_${action}`,
        module: Module.SETTINGS,
        newValues: details,
        durationMs,
      }),
      logEvent({
        userId: actor.userId,
        module: "SETTINGS",
        severity: "NOTICE",
        action: `SYSTEM_HEALTH_${action}`,
        payload: { action, ...details },
        durationMs,
        ip: actor.ip ?? null,
        userAgent: actor.userAgent ?? null,
      }).catch(() => {}),
    ]);

    return { action, message, durationMs, details };
  }
}
