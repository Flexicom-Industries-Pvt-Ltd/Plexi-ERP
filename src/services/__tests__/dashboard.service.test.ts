import { beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../../../test/prisma-mock";
import cache from "@/lib/cache";
import { DashboardService } from "../dashboard.service";
import { GateEntryStatus, Module } from "@/generated/prisma";

vi.mock("@/lib/db", () => ({ db }));

vi.mock("@/lib/gate/get-gate-stats", () => ({
  getGateStats: vi.fn().mockResolvedValue({
    inside: 4,
    waiting: 1,
    loading: 1,
    unloading: 1,
    verificationPending: 1,
    onHold: 1,
    gateOutToday: 3,
  }),
}));

describe("DashboardService", () => {
  beforeEach(async () => {
    await cache.clear();
    vi.clearAllMocks();
  });

  it("isolates queries strictly to readable modules for non-admin roles", async () => {
    const fixedNow = new Date("2026-12-09T11:30:00.000Z");

    db.gateEntry.findMany.mockResolvedValue([
      {
        id: "ge-1",
        entryNumber: "GE-20261209-001",
        truckNumber: "PB10XX1234",
        status: GateEntryStatus.ON_HOLD,
        arrivalTime: new Date("2026-12-09T10:00:00.000Z"),
      },
    ] as any);

    const overview = await DashboardService.getOverview({
      isSuperAdmin: false,
      permissions: [{ module: Module.SECURITY_GATE, canRead: true }],
      scope: "today",
      now: fixedNow,
    });

    expect(overview.visibleSections).toEqual({
      gate: true,
      inventory: false,
      production: false,
      hr: false,
      documents: false,
      audit: false,
    });
    expect(overview.gate?.inside).toBe(4);
    expect(overview.gate?.oldestHoldTruck?.waitMinutes).toBe(90);
    expect(overview.inventory).toBeNull();
    expect(overview.production).toBeNull();
    expect(overview.hr).toBeNull();
    expect(overview.documents).toBeNull();
    expect(overview.alerts[0]?.severity).toBe("CRITICAL");

    expect(db.inventoryItem.count).not.toHaveBeenCalled();
    expect(db.tapePlantPostProduction.aggregate).not.toHaveBeenCalled();
    expect(db.dailyAttendance.groupBy).not.toHaveBeenCalled();
    expect(db.issuedDocument.groupBy).not.toHaveBeenCalled();
  });

  it("aggregates all 7 production stages, inventory alerts, HR biometrics, and docs for SuperAdmin", async () => {
    const fixedNow = new Date("2026-12-09T11:30:00.000Z");

    db.gateEntry.findMany.mockResolvedValue([] as any);
    db.inventoryItem.count.mockResolvedValue(42);
    db.inventoryItem.findMany.mockResolvedValue([
      {
        id: "inv-1",
        code: "RM-PP-01",
        name: "PP Raffia Granules",
        currentStock: 120,
        minimumStock: 300,
        uom: { abbreviation: "kg" },
      },
      {
        id: "inv-2",
        code: "RM-CA-01",
        name: "Calcium Filler",
        currentStock: 800,
        minimumStock: 200,
        uom: { abbreviation: "kg" },
      },
    ] as any);
    db.gateEntry.count.mockResolvedValue(2);

    db.tapePlantPostProduction.aggregate.mockResolvedValue({
      _sum: { productionDoneKg: 1000, wasteKg: 80, plannedProductionKg: 1100 },
      _count: { _all: 2 },
    } as any);
    db.loomReadingSheet.aggregate.mockResolvedValue({
      _sum: { totalLoomProductionMeters: 4200, totalLoomProductionKg: 850, totalWastageKg: 12 },
      _avg: { averageEfficiency: 88.5 },
      _max: { runningLoomsCount: 64 },
    } as any);
    db.loomRollCuttingReport.aggregate.mockResolvedValue({
      _sum: { totalRollsCount: 18, totalMeters: 4100, totalNettWtKg: 840 },
    } as any);
    db.laminationProductionReport.aggregate.mockResolvedValue({
      _sum: { totalProductionMtrs: 2100, totalNetWtBefore: 500, totalNetWtAfter: 560 },
    } as any);
    db.laminationWastageReport.aggregate.mockResolvedValue({
      _sum: { totalWastageKg: 10 },
    } as any);
    db.printingDailyReport.aggregate.mockResolvedValue({
      _sum: { totalPrintMtrs: 1850, totalProductionMtrs: 1900, totalNetWt: 410, totalRolls: 9 },
    } as any);
    db.printingWastageReport.aggregate.mockResolvedValue({
      _sum: { totalWastageKg: 4 },
    } as any);
    db.valvomaticDailyReport.aggregate.mockResolvedValue({
      _sum: { totalProductionPcs: 6200, totalProductionKg: 420, totalWastageKg: 6, totalTargetPcs: 6500 },
    } as any);
    db.convertexDailyReport.aggregate.mockResolvedValue({
      _sum: { totalProductionPcs: 4800, totalProductionKg: 350, totalWastageKg: 5, totalTargetPcs: 5000 },
    } as any);
    db.rpProductionReport.findUnique.mockResolvedValue({
      totalProductionOnDate: 150,
      totalIssuedToTapePlant: 100,
      totalLumpsOnDate: 8,
      totalClosingStock: 420,
    } as any);
    db.rpWastageCollectionReport.findUnique.mockResolvedValue({
      grandTotalKg: 175,
    } as any);

    (db.dailyAttendance.groupBy as any).mockResolvedValue([
      { status: "PRESENT", _count: { _all: 72 } },
      { status: "LATE", _count: { _all: 5 } },
      { status: "ABSENT", _count: { _all: 9 } },
    ]);
    db.dailyAttendance.count
      .mockResolvedValueOnce(5)
      .mockResolvedValueOnce(3);
    db.biometricDevice.findMany.mockResolvedValue([
      { status: "ONLINE", lastLogAt: new Date("2026-12-09T11:25:00.000Z") },
      { status: "OFFLINE", lastLogAt: new Date("2026-12-09T08:00:00.000Z") },
    ] as any);
    db.biometricCommand.count.mockResolvedValue(1);

    (db.issuedDocument.groupBy as any).mockResolvedValue([
      { channel: "PRINT", _count: { _all: 7 } },
      { channel: "WHATSAPP_PDF", _count: { _all: 3 } },
    ]);
    db.issuedDocument.count.mockResolvedValue(1);
    db.issuedDocument.findMany.mockResolvedValue([
      {
        id: "doc-1",
        docRef: "GE-20261209-R01",
        title: "Gate Transport Slip",
        sourceModule: "SECURITY_GATE",
        channel: "WHATSAPP_PDF",
        status: "ISSUED",
        issuedByName: "Guard",
        issuedAt: new Date("2026-12-09T11:28:00.000Z"),
      },
    ] as any);
    db.logEntry.findMany.mockResolvedValue([
      {
        id: "log-1",
        module: "SECURITY_GATE",
        severity: "NOTICE",
        action: "GATE_ENTRY_CREATED",
        timestamp: new Date("2026-12-09T11:20:00.000Z"),
      },
    ] as any);

    const overview = await DashboardService.getOverview({
      isSuperAdmin: true,
      permissions: [],
      scope: "today",
      now: fixedNow,
    });

    expect(overview.dateKey).toBe("2026-12-09");
    expect(overview.production?.stages).toHaveLength(7);
    expect(overview.production?.stages[0].status).toBe("WARN"); // 8% tape waste > 5%
    expect(overview.production?.totalBagsPcs).toBe(11000); // 6200 + 4800
    expect(overview.production?.rpRecoveredKg).toBe(150);

    expect(overview.inventory?.lowStockCount).toBe(1);
    expect(overview.inventory?.pendingReceipts).toBe(2);

    expect(overview.hr?.presentCount).toBe(77);
    expect(overview.hr?.devicesOnline).toBe(1);
    expect(overview.hr?.devicesTotal).toBe(2);

    expect(overview.documents?.issuedToday).toBe(10);
    expect(overview.documents?.printCount).toBe(7);
    expect(overview.documents?.whatsappCount).toBe(3);

    expect(overview.alerts.some((a) => a.id === "hr-device-offline")).toBe(true);
    expect(overview.alerts.some((a) => a.id === "prod-waste-tape-plant")).toBe(true);
    expect(overview.recentLogs[0].kind).toBe("DOC");
  });

  it("caches per permission+date+scope and supports forceRefresh bypass", async () => {
    db.inventoryItem.count.mockResolvedValue(15);
    db.inventoryItem.findMany.mockResolvedValue([] as any);
    db.gateEntry.count.mockResolvedValue(0);

    await DashboardService.getOverview({
      isSuperAdmin: false,
      permissions: [{ module: Module.INVENTORY, canRead: true }],
      scope: "today",
      now: new Date("2026-12-09T11:00:00.000Z"),
    });
    await DashboardService.getOverview({
      isSuperAdmin: false,
      permissions: [{ module: Module.INVENTORY, canRead: true }],
      scope: "today",
      now: new Date("2026-12-09T11:00:05.000Z"),
    });

    expect(db.inventoryItem.count).toHaveBeenCalledTimes(1);

    await DashboardService.getOverview({
      isSuperAdmin: false,
      permissions: [{ module: Module.INVENTORY, canRead: true }],
      scope: "today",
      forceRefresh: true,
      now: new Date("2026-12-09T11:00:08.000Z"),
    });

    expect(db.inventoryItem.count).toHaveBeenCalledTimes(2);
  });

  it("isolates CONVERTEX and VALVOMATIC stages strictly in production pulse", async () => {
    db.convertexDailyReport.aggregate.mockResolvedValue({
      _sum: { totalProductionPcs: 2400, totalProductionKg: 180, totalWastageKg: 4, totalTargetPcs: 2500 },
    } as any);
    db.valvomaticDailyReport.aggregate.mockResolvedValue({
      _sum: { totalProductionPcs: 1500, totalProductionKg: 110, totalWastageKg: 2, totalTargetPcs: 1600 },
    } as any);

    const convOnly = await DashboardService.getOverview({
      isSuperAdmin: false,
      permissions: [{ module: Module.CONVERTEX, canRead: true }],
      scope: "today",
      now: new Date("2026-12-09T11:00:00.000Z"),
    });

    expect(convOnly.production?.stages.map((s) => s.key)).toEqual(["convertex"]);
    expect(convOnly.production?.stages[0].module).toBe(Module.CONVERTEX);
    expect(db.valvomaticDailyReport.aggregate).not.toHaveBeenCalled();

    vi.clearAllMocks();

    const valvoOnly = await DashboardService.getOverview({
      isSuperAdmin: false,
      permissions: [{ module: Module.VALVOMATIC, canRead: true }],
      scope: "today",
      now: new Date("2026-12-09T11:00:00.000Z"),
    });

    expect(valvoOnly.production?.stages.map((s) => s.key)).toEqual(["valvomatic"]);
    expect(valvoOnly.production?.stages[0].module).toBe(Module.VALVOMATIC);
    expect(db.convertexDailyReport.aggregate).not.toHaveBeenCalled();
  });
});
