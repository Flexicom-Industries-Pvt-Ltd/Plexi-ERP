import { beforeEach, describe, expect, it, vi } from "vitest";
import { Module } from "@/generated/prisma";
import { db } from "@/lib/db";
import cache from "@/lib/cache";
import { NotificationsService } from "../notifications.service";
import { ProductionApprovalsService } from "../production-approvals.service";

vi.mock("@/lib/db", () => ({
  db: {
    gateEntry: { count: vi.fn() },
    inventoryItem: { findMany: vi.fn() },
    issuedDocument: { count: vi.fn() },
    biometricDevice: { findMany: vi.fn() },
    biometricCommand: { count: vi.fn() },
    backgroundJobRecord: { count: vi.fn() },
  },
}));

describe("NotificationsService", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    await cache.clear();
  });

  it("queries and returns alerts strictly scoped to caller RBAC permissions", async () => {
    vi.mocked(db.gateEntry.count).mockResolvedValue(2);
    vi.mocked(db.inventoryItem.findMany).mockResolvedValue([
      { currentStock: 5, minimumStock: 10 },
      { currentStock: 50, minimumStock: 10 },
    ] as any);
    const prodSpy = vi
      .spyOn(ProductionApprovalsService, "countSubmitted")
      .mockResolvedValue(3);

    const summary = await NotificationsService.getSummary(
      {
        userId: "u-inv",
        isSuperAdmin: false,
        permissions: [{ module: Module.INVENTORY, canRead: true }],
      },
      true
    );

    expect(prodSpy).not.toHaveBeenCalled();
    expect(db.issuedDocument.count).not.toHaveBeenCalled();
    expect(db.backgroundJobRecord.count).not.toHaveBeenCalled();
    expect(summary.items.map((i) => i.id)).toEqual([
      "inventory-grn",
      "inventory-low-stock",
    ]);
    expect(summary.totalCount).toBe(3); // 2 pending GRNs + 1 low-stock SKU
  });

  it("aggregates all operational alerts cleanly for SuperAdmin", async () => {
    vi.mocked(db.gateEntry.count)
      .mockResolvedValueOnce(1) // ON_HOLD
      .mockResolvedValueOnce(2) // DOCUMENT_VERIFICATION
      .mockResolvedValueOnce(0); // pending GRN
    vi.mocked(db.inventoryItem.findMany).mockResolvedValue([]);
    vi.spyOn(ProductionApprovalsService, "countSubmitted").mockResolvedValue(4);
    vi.mocked(db.issuedDocument.count).mockResolvedValue(1);
    vi.mocked(db.biometricDevice.findMany).mockResolvedValue([
      { status: "ONLINE" },
      { status: "OFFLINE" },
    ] as any);
    vi.mocked(db.biometricCommand.count).mockResolvedValue(0);
    vi.mocked(db.backgroundJobRecord.count).mockResolvedValue(2);

    const summary = await NotificationsService.getSummary(
      {
        userId: "u-admin",
        isSuperAdmin: true,
        permissions: [],
      },
      true
    );

    expect(summary.criticalCount).toBe(1);
    expect(summary.totalCount).toBe(1 + 2 + 4 + 1 + 1 + 2);
    expect(summary.items.some((i) => i.id === "production-approvals")).toBe(true);
    expect(summary.items.some((i) => i.id === "settings-failed-jobs")).toBe(true);
  });
});
