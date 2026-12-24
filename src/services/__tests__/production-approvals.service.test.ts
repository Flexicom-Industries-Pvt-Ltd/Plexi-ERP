import { beforeEach, describe, expect, it, vi } from "vitest";
import { Module } from "@/generated/prisma";
import { db } from "@/lib/db";
import cache from "@/lib/cache";
import { ProductionApprovalsService } from "../production-approvals.service";
import { isSheetApproved } from "@/lib/production/approval-lock";
import { emitProductionSync } from "@/lib/realtime/production-bus";
import { logAudit } from "@/lib/audit-logger";
import { logEvent } from "@/lib/logging";

vi.mock("@/lib/db", () => {
  const mkDelegate = () => ({
    findMany: vi.fn().mockResolvedValue([]),
    count: vi.fn().mockResolvedValue(0),
    findUnique: vi.fn().mockResolvedValue(null),
    update: vi.fn().mockResolvedValue({}),
    updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    groupBy: vi.fn().mockResolvedValue([]),
  });
  return {
    db: {
      productionShift: mkDelegate(),
      tapePlantPlan: mkDelegate(),
      tapePlantTemperatureReading: mkDelegate(),
      tapePlantDriveParameter: mkDelegate(),
      tapePlantRawMaterial: mkDelegate(),
      tapePlantPostProduction: mkDelegate(),
      loomReadingSheet: mkDelegate(),
      loomRollCuttingReport: mkDelegate(),
      laminationProductionReport: mkDelegate(),
      laminationRawMaterialReport: mkDelegate(),
      laminationWastageReport: mkDelegate(),
      printingDailyReport: mkDelegate(),
      printingRawMaterialReport: mkDelegate(),
      printingWastageReport: mkDelegate(),
      convertexDailyReport: mkDelegate(),
      convertexWastageReport: mkDelegate(),
      valvomaticDailyReport: mkDelegate(),
      valvomaticWastageReport: mkDelegate(),
      rpWastageCollectionReport: mkDelegate(),
      rpProductionReport: mkDelegate(),
    },
  };
});

vi.mock("@/lib/realtime/production-bus", () => ({
  emitProductionSync: vi.fn(),
}));

vi.mock("@/lib/audit-logger", () => ({
  logAudit: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/logging", () => ({
  logEvent: vi.fn().mockResolvedValue("corr-app-1"),
}));

describe("ProductionApprovalsService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("enforces strict RBAC isolation: PRODUCTION role cannot access LOOM and read-only user sees canApprove=false", async () => {
    vi.mocked(db.laminationProductionReport.findMany).mockResolvedValue([
      {
        id: "lam-1",
        date: "2026-12-11",
        shiftName: "Day Shift",
        operatorName: "Raju",
        totalProductionMtrs: 4500,
        totalNetWtAfter: 320,
        status: "SUBMITTED",
        remarks: null,
        updatedAt: new Date("2026-12-11T08:00:00Z"),
      } as any,
    ]);

    const res = await ProductionApprovalsService.listQueue({
      userId: "u-prod",
      isSuperAdmin: false,
      permissions: [{ module: Module.PRODUCTION, canRead: true, canUpdate: false }],
    });

    expect(db.loomReadingSheet.findMany).not.toHaveBeenCalled();
    expect(db.loomRollCuttingReport.findMany).not.toHaveBeenCalled();
    expect(res.accessibleSections.some((s) => s.module === Module.LOOM)).toBe(false);
    expect(res.items).toHaveLength(1);
    expect(res.items[0].canApprove).toBe(false);
  });

  it("blocks reviewSheet with 403 when caller lacks update permission on target section", async () => {
    await expect(
      ProductionApprovalsService.reviewSheet(
        {
          userId: "u-lam-ro",
          isSuperAdmin: false,
          permissions: [{ module: Module.LAMINATION, canRead: true, canUpdate: false }],
        },
        {
          sheetType: "lamination-daily",
          id: "lam-1",
          decision: "APPROVE",
        }
      )
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("requires non-empty remark when returning sheet to DRAFT", async () => {
    vi.mocked(db.loomReadingSheet.findUnique).mockResolvedValue({
      id: "loom-1",
      date: "2026-12-11",
      shiftName: "Day Shift",
      status: "SUBMITTED",
      remarks: null,
    } as any);

    await expect(
      ProductionApprovalsService.reviewSheet(
        {
          userId: "u-sa",
          isSuperAdmin: true,
          permissions: [],
        },
        {
          sheetType: "loom-reading",
          id: "loom-1",
          decision: "RETURN_TO_DRAFT",
          remarks: "no",
        }
      )
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("approves loom sheet, records approvedBy, invalidates caches, emits sync event, and logs diff", async () => {
    vi.mocked(db.loomReadingSheet.findUnique).mockResolvedValue({
      id: "loom-1",
      date: "2026-12-11",
      shiftName: "Day Shift",
      status: "SUBMITTED",
      remarks: null,
    } as any);
    const invSpy = vi.spyOn(cache, "invalidatePattern");

    const result = await ProductionApprovalsService.reviewSheet(
      {
        userId: "u-sa",
        userName: "Plant Head",
        isSuperAdmin: true,
        permissions: [],
      },
      {
        sheetType: "loom-reading",
        id: "loom-1",
        decision: "APPROVE",
        remarks: "Verified all readings",
      }
    );

    expect(result).toEqual({
      id: "loom-1",
      sheetType: "loom-reading",
      status: "APPROVED",
      approvedBy: "Plant Head",
      approvedAt: expect.any(String),
    });
    expect(db.loomReadingSheet.update).toHaveBeenCalledWith({
      where: { id: "loom-1" },
      data: {
        status: "APPROVED",
        remarks: "Verified all readings",
        approvedBy: "Plant Head",
        approvedAt: expect.any(Date),
      },
    });
    expect(invSpy).toHaveBeenCalledWith("dashboard:*");
    expect(invSpy).toHaveBeenCalledWith("notifications:*");
    expect(emitProductionSync).toHaveBeenCalled();
    expect(logAudit).toHaveBeenCalled();
    expect(logEvent).toHaveBeenCalled();
  });

  it("exposes all 20 sheet types and approves grouped tape-plant-temperature slots atomically", async () => {
    vi.mocked(db.tapePlantTemperatureReading.findMany).mockResolvedValue([
      {
        id: "t-1",
        date: "2026-12-15",
        shiftId: "shift-day",
        shift: { name: "Day Shift" },
        status: "SUBMITTED",
        remarks: null,
        operatorName: "Amit",
        timeSlot: "08:00",
        updatedAt: new Date("2026-12-15T08:00:00Z"),
      } as any,
    ]);

    const queue = await ProductionApprovalsService.listQueue({
      userId: "u-sa",
      isSuperAdmin: true,
      permissions: [],
    });
    expect(queue.sheetTypes).toHaveLength(20);
    expect(queue.sheetTypes.some((s) => s.sheetType === "lamination-raw" && s.sheetLabel === "Body Raw Material Entry")).toBe(true);
    expect(queue.sheetTypes.some((s) => s.sheetType === "lamination-patch-raw" && s.sheetLabel === "Patch Raw Material Entry")).toBe(true);
    expect(isSheetApproved("APPROVED")).toBe(true);
    expect(isSheetApproved("SUBMITTED")).toBe(false);

    const res = await ProductionApprovalsService.reviewSheet(
      {
        userId: "u-sa",
        userName: "QA Approver",
        isSuperAdmin: true,
        permissions: [],
      },
      {
        sheetType: "tape-plant-temperature",
        id: "2026-12-15__shift-day",
        decision: "APPROVE",
        remarks: "Temp OK",
      }
    );

    expect(res).toEqual({
      id: "2026-12-15__shift-day",
      sheetType: "tape-plant-temperature",
      status: "APPROVED",
      approvedBy: "QA Approver",
      approvedAt: expect.any(String),
    });
    expect(db.tapePlantTemperatureReading.updateMany).toHaveBeenCalledWith({
      where: { date: "2026-12-15", shiftId: "shift-day" },
      data: {
        status: "APPROVED",
        remarks: "Temp OK",
        approvedBy: "QA Approver",
        approvedAt: expect.any(Date),
      },
    });
  });
});
