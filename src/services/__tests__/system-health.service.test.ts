import { beforeEach, describe, expect, it, vi } from "vitest";
import { SystemHealthService } from "../system-health.service";
import { db } from "@/lib/db";
import cache from "@/lib/cache";
import { MailService } from "../mail.service";
import { fetchNeonStorageTelemetry } from "@/lib/telemetry/neon-storage";
import { pruneExpiredLogs } from "@/lib/retention/log-retention";
import { pruneExpiredEvidencePhotos } from "@/lib/production/photo-retention";
import { pruneExpiredGatePhotos } from "@/lib/gate/gate-photo-retention";
import { logAudit } from "@/lib/audit-logger";
import { logEvent } from "@/lib/logging";

vi.mock("@/lib/db", () => ({
  db: {
    $queryRaw: vi.fn(),
    biometricDevice: { findMany: vi.fn() },
    biometricCommand: { count: vi.fn() },
    backgroundJobRecord: { findMany: vi.fn(), count: vi.fn() },
    logEntry: { count: vi.fn(), findMany: vi.fn() },
  },
}));

vi.mock("@/lib/telemetry/neon-storage", () => ({
  fetchNeonStorageTelemetry: vi.fn(),
}));

vi.mock("@/lib/retention/log-retention", () => ({
  DEFAULT_LOG_RETENTION_DAYS: 30,
  pruneExpiredLogs: vi.fn(),
}));

vi.mock("@/lib/production/photo-retention", () => ({
  pruneExpiredEvidencePhotos: vi.fn(),
}));

vi.mock("@/lib/gate/gate-photo-retention", () => ({
  pruneExpiredGatePhotos: vi.fn(),
}));

vi.mock("@/lib/audit-logger", () => ({
  logAudit: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/logging", () => ({
  logEvent: vi.fn().mockResolvedValue("corr-health-1"),
}));

describe("SystemHealthService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("assembles a HEALTHY snapshot cleanly without exposing secrets", async () => {
    vi.mocked(db.$queryRaw).mockResolvedValue([{ "?column?": 1 }]);
    vi.spyOn(MailService, "getPublicSettings").mockResolvedValue({
      enabled: true,
      host: "smtp.zoho.in",
      port: 465,
      secure: true,
      user: "erp@flexicom.com",
      hasPassword: true,
      fromName: "Flexicom ERP",
      fromEmail: "erp@flexicom.com",
      supportEmail: "it@flexicom.com",
      supportPhone: "101",
    });
    vi.mocked(db.biometricDevice.findMany).mockResolvedValue([
      {
        id: "dev-1",
        name: "Main Gate",
        serialNumber: "TW01",
        location: "Gate",
        status: "ONLINE",
        userCount: 120,
        lastConnected: new Date("2026-12-11T08:00:00Z"),
        lastLogAt: new Date("2026-12-11T08:05:00Z"),
      } as any,
    ]);
    vi.mocked(db.biometricCommand.count).mockResolvedValue(0);
    vi.mocked(db.backgroundJobRecord.findMany).mockResolvedValue([]);
    vi.mocked(db.backgroundJobRecord.count).mockResolvedValue(0);
    vi.mocked(db.logEntry.count).mockResolvedValue(0);
    vi.mocked(db.logEntry.findMany).mockResolvedValue([]);
    vi.mocked(fetchNeonStorageTelemetry).mockResolvedValue({
      totalDatabaseMB: 42.5,
      totalRows: 12000,
      mediaStorage: {
        totalExpiredMB: 1.2,
        gateExpiredCount: 2,
        productionExpiredCount: 1,
      },
    } as any);

    const snapshot = await SystemHealthService.getSnapshot();

    expect(snapshot.overallStatus).toBe("HEALTHY");
    expect(snapshot.database.status).toBe("UP");
    expect(snapshot.biometrics.onlineDevices).toBe(1);
    expect(snapshot.storage?.databaseSizeMB).toBe(42.5);
    expect(snapshot.smtp.configured).toBe(true);
    expect(JSON.stringify(snapshot)).not.toContain("pass");
  });

  it("reports CRITICAL when DB probe fails without crashing on rejected optional checks", async () => {
    vi.mocked(db.$queryRaw).mockRejectedValue(new Error("Connection refused"));
    vi.spyOn(MailService, "getPublicSettings").mockRejectedValue(new Error("DB down"));
    vi.mocked(db.biometricDevice.findMany).mockRejectedValue(new Error("DB down"));
    vi.mocked(db.biometricCommand.count).mockRejectedValue(new Error("DB down"));
    vi.mocked(db.backgroundJobRecord.findMany).mockRejectedValue(new Error("DB down"));
    vi.mocked(db.backgroundJobRecord.count).mockRejectedValue(new Error("DB down"));
    vi.mocked(db.logEntry.count).mockRejectedValue(new Error("DB down"));
    vi.mocked(db.logEntry.findMany).mockRejectedValue(new Error("DB down"));
    vi.mocked(fetchNeonStorageTelemetry).mockRejectedValue(new Error("DB down"));

    const snapshot = await SystemHealthService.getSnapshot();

    expect(snapshot.overallStatus).toBe("CRITICAL");
    expect(snapshot.database.status).toBe("DOWN");
    expect(snapshot.database.error).toContain("Connection refused");
  });

  it("executes CLEAR_CACHE, PRUNE_LOGS, and PRUNE_PHOTOS maintenance actions with audit logging", async () => {
    await cache.set("temp:test", "123", 60);
    const clearSpy = vi.spyOn(cache, "clear");
    const clearRes = await SystemHealthService.runMaintenanceAction("CLEAR_CACHE", {
      userId: "u-1",
    });
    expect(clearSpy).toHaveBeenCalled();
    expect(clearRes.action).toBe("CLEAR_CACHE");

    vi.mocked(pruneExpiredLogs).mockResolvedValue({
      success: true,
      deletedEntries: 50,
      deletedDiffs: 12,
      retentionDays: 30,
      batchesRun: 1,
      hasMore: false,
      cutoffDate: "2026-11-11",
    } as any);
    const logsRes = await SystemHealthService.runMaintenanceAction("PRUNE_LOGS", {
      userId: "u-1",
    });
    expect(logsRes.details.deletedEntries).toBe(50);

    vi.mocked(pruneExpiredEvidencePhotos).mockResolvedValue({ totalPruned: 4 } as any);
    vi.mocked(pruneExpiredGatePhotos).mockResolvedValue({ totalPruned: 3 } as any);
    const photosRes = await SystemHealthService.runMaintenanceAction("PRUNE_PHOTOS", {
      userId: "u-1",
    });
    expect(photosRes.details.totalPruned).toBe(7);
    expect(logAudit).toHaveBeenCalledTimes(3);
    expect(logEvent).toHaveBeenCalledTimes(3);
  });
});
