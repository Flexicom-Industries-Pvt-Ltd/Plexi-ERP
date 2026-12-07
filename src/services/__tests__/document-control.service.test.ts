import { describe, it, expect, vi, beforeEach } from "vitest";
import { DocumentControlService } from "../document-control.service";
import { db } from "../../../test/prisma-mock";

describe("DocumentControlService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("assigns sequential revision numbers while leaving previous copies ISSUED", async () => {
    vi.mocked(db.issuedDocument.aggregate).mockResolvedValue({
      _max: { revision: 2 },
    } as any);

    vi.mocked(db.issuedDocument.create).mockImplementation(async ({ data }: any) => ({
      id: "doc-3",
      issuedAt: new Date("2026-12-05T10:00:00Z"),
      retractedById: null,
      retractedByName: null,
      retractedAt: null,
      retractReason: null,
      ...data,
    }));

    const result = await DocumentControlService.issueDocument({
      baseRef: "LAM-PR-20261205-DAYSHIFT",
      sourceModule: "LAMINATION",
      docType: "DAILY_PRODUCTION",
      title: "Daily Lamination Production Report (2026-12-05)",
      businessDate: "2026-12-05",
      shiftName: "Day Shift",
      issuedById: "user-1",
      issuedByName: "Operator A",
    });

    expect(result.revision).toBe(3);
    expect(result.docRef).toBe("LAM-PR-20261205-DAYSHIFT-R03");
    expect(result.status).toBe("ISSUED");
    expect(db.issuedDocument.updateMany).not.toHaveBeenCalled();
  });

  it("filters and searches issued documents by docRef and metadata", async () => {
    vi.mocked(db.issuedDocument.findMany)
      .mockResolvedValueOnce([
        {
          id: "doc-1",
          docRef: "CVX-20261205-DAYSHIFT-M1-R01",
          baseRef: "CVX-20261205-DAYSHIFT-M1",
          revision: 1,
          sourceModule: "CONVERTEX",
          docType: "DAILY_PRODUCTION",
          title: "Convertex Daily Production Report",
          channel: "PRINT",
          status: "ISSUED",
          issuedAt: new Date("2026-12-05T09:00:00Z"),
        },
      ] as any)
      .mockResolvedValueOnce([{ issuedById: "user-1", issuedByName: "Operator A" }] as any);

    vi.mocked(db.issuedDocument.count)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(5)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(2);

    const res = await DocumentControlService.listDocuments({
      q: "CVX-20261205",
      sourceModule: "CONVERTEX",
      status: "ISSUED",
      page: 1,
      limit: 25,
    });

    expect(res.items).toHaveLength(1);
    expect(res.items[0].docRef).toBe("CVX-20261205-DAYSHIFT-M1-R01");
    expect(res.stats).toEqual({
      totalAll: 6,
      issuedCount: 5,
      retractedCount: 1,
      issuedTodayCount: 2,
    });
  });

  it("retracts an active document with mandatory reason without modifying source reports", async () => {
    vi.mocked(db.issuedDocument.findUnique).mockResolvedValue({
      id: "doc-1",
      docRef: "GATE-GE-2026-0001-R01",
      baseRef: "GATE-GE-2026-0001",
      sourceModule: "SECURITY_GATE",
      docType: "GATE_TRANSPORT_SLIP",
      status: "ISSUED",
    } as any);

    vi.mocked(db.issuedDocument.update).mockImplementation(async ({ data }: any) => ({
      id: "doc-1",
      docRef: "GATE-GE-2026-0001-R01",
      baseRef: "GATE-GE-2026-0001",
      sourceModule: "SECURITY_GATE",
      docType: "GATE_TRANSPORT_SLIP",
      ...data,
    }));

    const retracted = await DocumentControlService.retractDocument({
      docRef: "GATE-GE-2026-0001-R01",
      reason: "Incorrect truck tare weight",
      retractedById: "mgr-1",
      retractedByName: "Plant Manager",
    });

    expect(retracted.status).toBe("RETRACTED");
    expect(retracted.retractReason).toBe("Incorrect truck tare weight");
    expect(retracted.retractedByName).toBe("Plant Manager");
  });

  it("rejects duplicate retraction or too-short reason", async () => {
    await expect(
      DocumentControlService.retractDocument({
        docRef: "CVX-R01",
        reason: "no",
      })
    ).rejects.toThrow("at least 3 characters");

    vi.mocked(db.issuedDocument.findUnique).mockResolvedValue({
      id: "doc-2",
      docRef: "CVX-R01",
      status: "RETRACTED",
    } as any);

    await expect(
      DocumentControlService.retractDocument({
        docRef: "CVX-R01",
        reason: "Already voided earlier",
      })
    ).rejects.toThrow("already been retracted");
  });
});
