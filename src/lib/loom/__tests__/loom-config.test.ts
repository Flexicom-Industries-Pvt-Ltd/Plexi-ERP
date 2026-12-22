import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_TOTAL_FACTORY_LOOMS,
  TOTAL_FACTORY_LOOMS_CONFIG_KEY,
  buildLoomRanges,
} from "../loom-constants";

const mockFindUnique = vi.fn();
const mockCreate = vi.fn();
const mockUpdate = vi.fn();
const mockFindManyMappings = vi.fn();

vi.mock("@/lib/db", () => ({
  db: {
    configParameter: {
      findUnique: (...args: unknown[]) => mockFindUnique(...args),
      create: (...args: unknown[]) => mockCreate(...args),
      update: (...args: unknown[]) => mockUpdate(...args),
    },
    loomMachineMapping: {
      findMany: (...args: unknown[]) => mockFindManyMappings(...args),
    },
  },
}));

import {
  LoomDeductionConflictError,
  getLoomFleetStatus,
  getTotalFactoryLooms,
  invalidateTotalFactoryLoomsCache,
  setTotalFactoryLooms,
} from "../loom-config";

describe("Circular Loom Fleet Configuration & Safety Guards", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    invalidateTotalFactoryLoomsCache();
  });

  it("defaults to 94 circular looms and builds dynamic shed buckets", async () => {
    expect(DEFAULT_TOTAL_FACTORY_LOOMS).toBe(94);

    mockFindUnique.mockResolvedValueOnce(null);
    const total = await getTotalFactoryLooms();
    expect(total).toBe(94);

    const ranges = buildLoomRanges(94);
    expect(ranges).toHaveLength(10);
    expect(ranges[0]).toEqual({ start: 1, end: 10, label: "+1..10" });
    expect(ranges[9]).toEqual({ start: 91, end: 94, label: "+91..94" });
  });

  it("adds looms cleanly and persists TOTAL_FACTORY_LOOMS in ConfigParameter", async () => {
    mockFindUnique
      .mockResolvedValueOnce({ value: "91" }) // getTotalFactoryLooms inside setTotalFactoryLooms
      .mockResolvedValueOnce({ key: TOTAL_FACTORY_LOOMS_CONFIG_KEY, value: "91" }); // existing check
    mockUpdate.mockResolvedValueOnce({ value: "94" });

    const result = await setTotalFactoryLooms(94, "admin@flexicom.in");
    expect(result).toEqual({
      previousTotal: 91,
      totalLooms: 94,
      delta: 3,
    });
    expect(mockUpdate).toHaveBeenCalledWith({
      where: { key: TOTAL_FACTORY_LOOMS_CONFIG_KEY },
      data: expect.objectContaining({
        value: "94",
        updatedBy: "admin@flexicom.in",
      }),
    });
  });

  it("blocks deducting looms below the highest allocated loom number", async () => {
    mockFindUnique.mockResolvedValueOnce({ value: "94" });
    mockFindManyMappings.mockResolvedValueOnce([
      { qualityCode: "UTCL/LPP/W/500/60", loomNumbers: [92, 94] },
    ]);

    await expect(setTotalFactoryLooms(91, "admin@flexicom.in")).rejects.toBeInstanceOf(
      LoomDeductionConflictError
    );
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("computes minSafeFloor accurately in fleet status", async () => {
    mockFindUnique.mockResolvedValueOnce({ value: "94" });
    mockFindManyMappings.mockResolvedValueOnce([
      { qualityCode: "PP/W/500", colorGroup: "White", loomNumbers: [1, 2, 92] },
    ]);

    const status = await getLoomFleetStatus();
    expect(status.totalLooms).toBe(94);
    expect(status.allocatedCount).toBe(3);
    expect(status.idleCount).toBe(91);
    expect(status.minSafeFloor).toBe(92);
    expect(status.looms).toHaveLength(94);
    expect(status.looms[93]).toEqual({
      loomNumber: 94,
      isAllocated: false,
      qualityCode: null,
      colorGroup: null,
    });
  });
});
