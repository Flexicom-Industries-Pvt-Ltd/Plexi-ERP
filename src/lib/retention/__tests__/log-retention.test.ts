import { describe, it, expect, vi, beforeEach } from "vitest";
import { computeLogCutoffDate, pruneExpiredLogs } from "../log-retention";
import { db } from "@/lib/db";

const mockTx = {
  logEntry: {
    findMany: vi.fn(),
    deleteMany: vi.fn(),
  },
  logDiff: {
    deleteMany: vi.fn(),
  },
};

vi.mock("@/lib/db", () => ({
  db: {
    $transaction: vi.fn((cb: any) => cb(mockTx)),
  },
}));

describe("7-Day Batched Log Retention", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("computes exact cutoff timestamps clamped at minimum 1 day", () => {
    const fixed = new Date("2026-12-02T07:00:00.000Z");
    expect(computeLogCutoffDate(7, fixed).toISOString()).toBe("2026-11-25T07:00:00.000Z");
    expect(computeLogCutoffDate(0, fixed).toISOString()).toBe("2026-11-25T07:00:00.000Z");
    expect(computeLogCutoffDate(-5, fixed).toISOString()).toBe("2026-12-01T07:00:00.000Z");
  });

  it("deletes child LogDiff rows before parent LogEntry rows across multiple batches", async () => {
    const callOrder: string[] = [];
    mockTx.logEntry.findMany
      .mockResolvedValueOnce([{ id: "l1" }, { id: "l2" }])
      .mockResolvedValueOnce([{ id: "l3" }]);
    mockTx.logDiff.deleteMany.mockImplementation(async () => {
      callOrder.push("diff");
      return { count: 1 };
    });
    mockTx.logEntry.deleteMany.mockImplementation(async () => {
      callOrder.push("entry");
      return { count: 2 };
    });

    const result = await pruneExpiredLogs({
      retentionDays: 7,
      batchSize: 2,
      maxBatches: 5,
      now: new Date("2026-12-02T07:00:00.000Z"),
    });

    expect(result.success).toBe(true);
    expect(result.batchesRun).toBe(2);
    expect(result.hasMore).toBe(false);
    expect(callOrder).toEqual(["diff", "entry", "diff", "entry"]);
    expect(db.$transaction).toHaveBeenCalledTimes(2);
  });

  it("stops cleanly at maxBatches and reports hasMore=true when backlog remains", async () => {
    mockTx.logEntry.findMany.mockResolvedValue([{ id: "a" }, { id: "b" }]);
    mockTx.logDiff.deleteMany.mockResolvedValue({ count: 1 });
    mockTx.logEntry.deleteMany.mockResolvedValue({ count: 2 });

    const result = await pruneExpiredLogs({
      retentionDays: 7,
      batchSize: 2,
      maxBatches: 2,
    });

    expect(result.success).toBe(true);
    expect(result.batchesRun).toBe(2);
    expect(result.deletedEntries).toBe(4);
    expect(result.deletedDiffs).toBe(2);
    expect(result.hasMore).toBe(true);
  });

  it("handles transaction errors cleanly without crashing", async () => {
    (db.$transaction as any).mockRejectedValueOnce(new Error("Neon timeout"));

    const result = await pruneExpiredLogs({ retentionDays: 7 });

    expect(result.success).toBe(false);
    expect(result.deletedEntries).toBe(0);
    expect(result.error).toBe("Neon timeout");
  });
});
