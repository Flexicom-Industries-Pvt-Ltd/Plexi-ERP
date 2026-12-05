import { beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { computeChangedFields, logDiff, logEvent, redactPayload } from "../logging";

vi.mock("@/lib/retention/schedule-background", () => ({
  scheduleRetentionBackground: (task: () => Promise<void>) => {
    void task();
  },
}));

describe("logging redaction, diff compaction, and storage optimization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (db.logEntry.create as any).mockResolvedValue({
      id: "log-1",
      correlationId: "corr-1",
      timestamp: new Date(),
    });
  });

  describe("redactPayload", () => {
    it("sanitizes secrets and Base64 data URIs in both original and redacted slots", () => {
      const dataUri = "data:image/jpeg;base64," + "A".repeat(1200);
      const result = redactPayload({
        password: "super-secret-password",
        nested: { api_key: "secret-key", fileUrl: dataUri },
        createdAt: new Date("2026-12-05T10:00:00.000Z"),
      });

      expect(result.original.password).toBe("[REDACTED]");
      expect(result.redacted.password).toBe("[REDACTED]");
      expect(result.original.nested.api_key).toBe("[REDACTED]");
      expect(result.original.nested.fileUrl).toBe(`[DATA_URI_OMITTED:${dataUri.length}b]`);
      expect(result.redacted.nested.fileUrl).toBe(`[DATA_URI_OMITTED:${dataUri.length}b]`);
      expect(result.redacted.createdAt).toBe("2026-12-05T10:00:00.000Z");
    });

    it("caps huge strings, oversized arrays, and deep nesting to protect TOAST storage", () => {
      const hugeText = "x".repeat(3500);
      const hugeArray = Array.from({ length: 75 }, (_, i) => ({ idx: i }));
      const deep = { a: { b: { c: { d: { e: { f: { g: "too-deep" } } } } } } };

      const { redacted } = redactPayload({ hugeText, hugeArray, deep });

      expect(redacted.hugeText).toContain("...[TRUNCATED:3500c]");
      expect(redacted.hugeText.length).toBeLessThan(2120);
      expect(redacted.hugeArray).toHaveLength(51);
      expect(redacted.hugeArray[50]).toEqual({ _truncatedItems: 25, _totalItems: 75 });
      expect(redacted.deep.a.b.c.d.e).toBe("[MAX_DEPTH_OMITTED]");
    });
  });

  describe("computeChangedFields", () => {
    it("extracts only changed fields and omits unchanged noise", () => {
      const before = {
        id: "gate-1",
        truckNumber: "MH12AB1234",
        status: "ARRIVED",
        parkingLocation: null,
        unchangedLargeArray: [1, 2, 3],
      };
      const after = {
        id: "gate-1",
        truckNumber: "MH12AB1234",
        status: "PARKING",
        parkingLocation: "BAY-4",
        unchangedLargeArray: [1, 2, 3],
      };

      expect(computeChangedFields(before, after)).toEqual({
        changedKeys: ["status", "parkingLocation"],
        beforeDiff: { status: "ARRIVED", parkingLocation: null },
        afterDiff: { status: "PARKING", parkingLocation: "BAY-4" },
      });
    });
  });

  describe("logEvent & logDiff", () => {
    it("stores a single sanitized payload copy and keeps redactedPayload empty to avoid 2x TOAST bloat", async () => {
      await logEvent({
        userId: "u1",
        module: "AUTH",
        severity: "INFO",
        action: "Login Attempt",
        payload: { email: "ops@flexicom.com", password: "secret", fileUrl: "data:image/png;base64," + "Z".repeat(700) },
      });

      await new Promise((r) => setTimeout(r, 0));

      expect(db.logEntry.create).toHaveBeenCalledTimes(1);
      const createArg = (db.logEntry.create as any).mock.calls[0][0].data;
      expect(createArg.payload).toEqual({
        email: "ops@flexicom.com",
        password: "[REDACTED]",
        fileUrl: "[DATA_URI_OMITTED:722b]",
      });
      expect(createArg.redactedPayload).toEqual({});
    });

    it("stores only changed keys in logDiff", async () => {
      await logDiff({
        userId: "u1",
        module: "SECURITY_GATE",
        entity: "GateEntry",
        entityId: "g1",
        before: { status: "ARRIVED", remarks: "same", truck: "TRK-1" },
        after: { status: "PARKING", remarks: "same", truck: "TRK-1" },
      });

      await new Promise((r) => setTimeout(r, 0));

      const createArg = (db.logEntry.create as any).mock.calls[0][0].data;
      expect(createArg.payload).toEqual({
        entity: "GateEntry",
        entityId: "g1",
        changedKeys: ["status"],
      });
      expect(createArg.diffs.create[0]).toEqual({
        entity: "GateEntry",
        entityId: "g1",
        before: { status: "ARRIVED" },
        after: { status: "PARKING" },
      });
    });
  });
});
