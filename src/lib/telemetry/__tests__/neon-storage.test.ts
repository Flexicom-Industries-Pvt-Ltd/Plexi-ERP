import { describe, it, expect } from "vitest";
import {
  bytesToMB,
  classifyTableModule,
  buildNeonStorageSnapshot,
} from "../neon-storage";

describe("Neon Storage Telemetry Analytics", () => {
  it("converts bytes to MB rounded to 2 decimals safely", () => {
    expect(bytesToMB(0)).toBe(0);
    expect(bytesToMB(-100)).toBe(0);
    expect(bytesToMB(1024 * 1024)).toBe(1);
    expect(bytesToMB(Math.round(34.51 * 1024 * 1024))).toBe(34.51);
  });

  it("classifies ERP PostgreSQL tables into expected functional modules", () => {
    expect(classifyTableModule("LogEntry")).toBe("Audit & Logs");
    expect(classifyTableModule("AuditLog")).toBe("Audit & Logs");
    expect(classifyTableModule("GateDocument")).toBe("Security Gate");
    expect(classifyTableModule("GateStatusLog")).toBe("Security Gate");
    expect(classifyTableModule("TapePlantTemperatureReading")).toBe("Tape Plant");
    expect(classifyTableModule("LoomReadingEntry")).toBe("Loom & Roll Stock");
    expect(classifyTableModule("ProductionRoll")).toBe("Loom & Roll Stock");
    expect(classifyTableModule("LaminationReport")).toBe("Downstream Production");
    expect(classifyTableModule("InventoryItem")).toBe("Inventory & Masters");
    expect(classifyTableModule("User")).toBe("System & Auth");
  });

  it("aggregates table sizes, module breakdown, quota percentage, and media stats accurately", () => {
    const MB = 1024 * 1024;
    const snapshot = buildNeonStorageSnapshot({
      databaseName: "neondb",
      totalDatabaseBytes: 64 * MB,
      planQuotaMB: 512,
      rawTables: [
        {
          tableName: "LogEntry",
          totalBytes: 34 * MB,
          dataBytes: 33 * MB,
          indexBytes: 1 * MB,
          rows: 1946,
          deadTuples: 12,
        },
        {
          tableName: "GateDocument",
          totalBytes: 4 * MB,
          dataBytes: 3.9 * MB,
          indexBytes: 0.1 * MB,
          rows: 58,
          deadTuples: 0,
        },
        {
          tableName: "LogDiff",
          totalBytes: 2 * MB,
          dataBytes: 1.8 * MB,
          indexBytes: 0.2 * MB,
          rows: 795,
          deadTuples: 0,
        },
      ],
      mediaStorage: {
        gateUploadsCount: 28,
        gateUploadsBytes: 2.8 * MB,
        gateUploadsMB: 2.8,
        gateExpiredCount: 8,
        gateExpiredBytes: 0.8 * MB,
        gateExpiredMB: 0.8,
        productionPhotosCount: 10,
        productionPhotosBytes: 1.2 * MB,
        productionPhotosMB: 1.2,
        productionExpiredCount: 0,
        productionExpiredBytes: 0,
        productionExpiredMB: 0,
        totalMediaMB: 4,
        totalExpiredMB: 0.8,
      },
      collectedAt: "2026-12-02T06:45:00.000Z",
    });

    expect(snapshot.totalDatabaseMB).toBe(64);
    expect(snapshot.usagePct).toBe(12.5);
    expect(snapshot.totalRows).toBe(2799);
    expect(snapshot.totalDeadTuples).toBe(12);
    expect(snapshot.tables.map((t) => t.tableName)).toEqual([
      "LogEntry",
      "GateDocument",
      "LogDiff",
    ]);

    expect(snapshot.byModule[0].module).toBe("Audit & Logs");
    expect(snapshot.byModule[0].totalMB).toBe(36);
    expect(snapshot.byModule[0].tableCount).toBe(2);
    expect(snapshot.byModule[1].module).toBe("Security Gate");
    expect(snapshot.byModule[1].totalMB).toBe(4);
  });
});
