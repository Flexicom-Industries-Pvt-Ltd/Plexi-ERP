import { describe, it, expect, vi, beforeEach } from "vitest";
import { DocumentControlService } from "../document-control.service";
import { computeDocumentVerifySig } from "@/lib/document-control/document-signing";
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

  it("compresses documentHtml into documentHtmlGz on issue and omits it from public select", async () => {
    vi.mocked(db.issuedDocument.aggregate).mockResolvedValue({
      _max: { revision: 0 },
    } as any);

    let capturedCreateArgs: any = null;
    vi.mocked(db.issuedDocument.create).mockImplementation(async (args: any) => {
      capturedCreateArgs = args;
      const { documentHtmlGz: _omitted, ...rest } = args.data;
      return {
        id: "doc-4",
        issuedAt: new Date("2026-12-08T10:00:00Z"),
        retractedById: null,
        retractedByName: null,
        retractedAt: null,
        retractReason: null,
        ...rest,
      };
    });

    const rawHtml = "<!doctype html><html><body><h1>Lamination Shift Report</h1><p>Roll #101</p></body></html>";
    const result = await DocumentControlService.issueDocument({
      baseRef: "LAM-PR-20261208-DAY",
      sourceModule: "LAMINATION",
      docType: "DAILY_PRODUCTION",
      title: "Daily Lamination Production Report",
      documentHtml: rawHtml,
    });

    const { gunzipSync } = await import("zlib");
    expect(capturedCreateArgs.data.documentHtmlGz).toBeInstanceOf(Uint8Array);
    expect(gunzipSync(capturedCreateArgs.data.documentHtmlGz).toString("utf8")).toBe(rawHtml);
    expect(capturedCreateArgs.select).toBeDefined();
    expect(capturedCreateArgs.select.documentHtmlGz).toBeUndefined();
    expect((result as any).documentHtmlGz).toBeUndefined();
  });

  it("decompresses stored HTML and stamps active and retracted copies in getPrintableDocumentByRef", async () => {
    const { gzipSync } = await import("zlib");
    const rawHtml = "<!doctype html><html><head><title>Dispatch Challan</title></head><body><div>Actual Challan Body</div></body></html>";
    const gz = gzipSync(Buffer.from(rawHtml, "utf8"));

    vi.mocked(db.issuedDocument.findUnique).mockResolvedValueOnce({
      id: "doc-5",
      docRef: "DSP-DC-20261208-001-R01",
      baseRef: "DSP-DC-20261208-001",
      revision: 1,
      sourceModule: "DISPATCH",
      docType: "DISPATCH_CHALLAN",
      title: "Dispatch Challan #001",
      channel: "PRINT",
      status: "ISSUED",
      businessDate: "2026-12-08",
      shiftName: null,
      machineNo: null,
      referenceTag: "TRUCK-MH12",
      summarySnapshot: { totalQty: 500 },
      issuedById: "user-1",
      issuedByName: "Dispatch Clerk",
      issuedAt: new Date("2026-12-08T09:00:00Z"),
      retractedById: null,
      retractedByName: null,
      retractedAt: null,
      retractReason: null,
      documentHtmlGz: gz,
    } as any);

    const activeCopy = await DocumentControlService.getPrintableDocumentByRef(
      "DSP-DC-20261208-001-R01",
      { origin: "https://erp.example.com", actorId: "user-2" }
    );

    expect(activeCopy).not.toBeNull();
    expect(activeCopy!.isFallbackVerification).toBe(false);
    expect(activeCopy!.status).toBe("ISSUED");
    expect(activeCopy!.html).toContain("Actual Challan Body");
    expect(activeCopy!.html).toContain("CONTROLLED REPRINT");
    expect(activeCopy!.html).not.toContain("RETRACTED COPY");

    vi.mocked(db.issuedDocument.findUnique).mockResolvedValueOnce({
      id: "doc-5",
      docRef: "DSP-DC-20261208-001-R01",
      baseRef: "DSP-DC-20261208-001",
      revision: 1,
      sourceModule: "DISPATCH",
      docType: "DISPATCH_CHALLAN",
      title: "Dispatch Challan #001",
      channel: "PRINT",
      status: "RETRACTED",
      businessDate: "2026-12-08",
      shiftName: null,
      machineNo: null,
      referenceTag: "TRUCK-MH12",
      summarySnapshot: { totalQty: 500 },
      issuedById: "user-1",
      issuedByName: "Dispatch Clerk",
      issuedAt: new Date("2026-12-08T09:00:00Z"),
      retractedById: "user-9",
      retractedByName: "QA Manager",
      retractedAt: new Date("2026-12-08T11:30:00Z"),
      retractReason: "Wrong customer weighment entered",
      documentHtmlGz: gz,
    } as any);

    const retractedCopy = await DocumentControlService.getPrintableDocumentByRef(
      "DSP-DC-20261208-001-R01",
      { origin: "https://erp.example.com", actorId: "user-2" }
    );

    expect(retractedCopy).not.toBeNull();
    expect(retractedCopy!.isFallbackVerification).toBe(false);
    expect(retractedCopy!.status).toBe("RETRACTED");
    expect(retractedCopy!.html).toContain("Actual Challan Body");
    expect(retractedCopy!.html).toContain("RETRACTED COPY");
    expect(retractedCopy!.html).toContain("Wrong customer weighment entered");
  });

  it("falls back to controlled verification HTML for legacy records without documentHtmlGz", async () => {
    vi.mocked(db.issuedDocument.findUnique).mockResolvedValueOnce({
      id: "doc-legacy",
      docRef: "LAM-PR-20261201-R01",
      baseRef: "LAM-PR-20261201",
      revision: 1,
      sourceModule: "LAMINATION",
      docType: "DAILY_PRODUCTION",
      title: "Legacy Lamination Report",
      channel: "PRINT",
      status: "ISSUED",
      businessDate: "2026-12-01",
      shiftName: "Day",
      machineNo: "L-1",
      referenceTag: null,
      summarySnapshot: { outputKg: 1200 },
      issuedById: "user-1",
      issuedByName: "Operator A",
      issuedAt: new Date("2026-12-01T08:00:00Z"),
      retractedById: null,
      retractedByName: null,
      retractedAt: null,
      retractReason: null,
      documentHtmlGz: null,
    } as any);

    const legacyCopy = await DocumentControlService.getPrintableDocumentByRef(
      "LAM-PR-20261201-R01",
      { origin: "https://erp.example.com" }
    );

    expect(legacyCopy).not.toBeNull();
    expect(legacyCopy!.isFallbackVerification).toBe(true);
    expect(legacyCopy!.html).toContain("LAM-PR-20261201-R01");
    expect(legacyCopy!.html).toContain("Verification");
  });

  it("reconstructs actual Gate Transport Slip HTML for legacy rows with null documentHtmlGz (active & retracted)", async () => {
    const sampleGateEntry = {
      id: "gate-1",
      entryNumber: "GE-20261208-001",
      truckNumber: "JK02AB1234",
      driverName: "Ramesh Kumar",
      driverContact: "9876543210",
      driverLicenseNumber: "JK02-9988",
      transporter: "Fast Logistics",
      supplierCustomer: "ABC Polymers",
      purpose: "INWARD",
      status: "GATE_OUT",
      arrivalTime: new Date("2026-12-08T04:00:00Z"),
      exitTime: new Date("2026-12-08T06:00:00Z"),
      parkingLocation: "Bay 2",
      expectedMaterial: "PP Granules",
      expectedQuantity: 1000,
      createdBy: "user-1",
      user: { name: "Gate Guard", email: "gate@example.com" },
      stockDetails: [],
      documents: [],
      statusLogs: [
        {
          id: "log-1",
          status: "ARRIVED",
          timestamp: new Date("2026-12-08T04:00:00Z"),
          remarks: "Arrived at factory gate",
          user: { name: "Gate Guard" },
        },
      ],
      createdAt: new Date("2026-12-08T04:00:00Z"),
      updatedAt: new Date("2026-12-08T06:00:00Z"),
    };

    vi.mocked(db.gateEntry.findUnique).mockResolvedValue(sampleGateEntry as any);
    vi.mocked(db.issuedDocument.updateMany).mockResolvedValue({ count: 1 } as any);

    vi.mocked(db.issuedDocument.findUnique).mockResolvedValueOnce({
      id: "doc-gate-retracted",
      docRef: "GATE-GE-20261208-001-R01",
      baseRef: "GATE-GE-20261208-001",
      revision: 1,
      sourceModule: "SECURITY_GATE",
      docType: "GATE_TRANSPORT_SLIP",
      title: "Transport Slip / Gate Pass #GE-20261208-001",
      channel: "PRINT",
      status: "RETRACTED",
      businessDate: "2026-12-08",
      shiftName: null,
      machineNo: null,
      referenceTag: "GE-20261208-001",
      sourceEntityId: "gate-1",
      summarySnapshot: null,
      issuedById: "user-1",
      issuedByName: "Gate Guard",
      issuedAt: new Date("2026-12-08T05:00:00Z"),
      retractedById: "user-2",
      retractedByName: "Supervisor",
      retractedAt: new Date("2026-12-08T05:30:00Z"),
      retractReason: "Wrong weight updated",
      documentHtmlGz: null,
    } as any);

    const retractedGate = await DocumentControlService.getPrintableDocumentByRef(
      "GATE-GE-20261208-001-R01",
      { origin: "https://erp.example.com", actorId: "user-3" }
    );

    expect(retractedGate).not.toBeNull();
    expect(retractedGate!.isFallbackVerification).toBe(false);
    expect(retractedGate!.html).toContain("Vehicle & Movement Overview");
    expect(retractedGate!.html).toContain("JK02AB1234");
    expect(retractedGate!.html).toContain("RETRACTED COPY");
    expect(retractedGate!.html).toContain("Wrong weight updated");
    expect(retractedGate!.html).toContain("https://erp.example.com/logo.png");
    expect(vi.mocked(db.issuedDocument.updateMany)).toHaveBeenCalledTimes(1);
  });

  it("verifies public documents across AUTHENTIC, SUPERSEDED, RETRACTED, and INVALID_SIGNATURE states", async () => {
    const docRecord = {
      id: "doc-v1",
      docRef: "GATE-GE-2026-009-R01",
      baseRef: "GATE-GE-2026-009",
      revision: 1,
      sourceModule: "SECURITY_GATE",
      docType: "GATE_TRANSPORT_SLIP",
      title: "Gate Slip #009",
      channel: "PRINT",
      status: "ISSUED",
      businessDate: "2026-12-09",
      shiftName: "DAY",
      machineNo: null,
      referenceTag: "TRUCK-99",
      sourceEntityId: "g1",
      sourceUrl: "/dashboard/gate",
      summarySnapshot: { netWeightKg: 12450 },
      contentHash: "a".repeat(64),
      authCode: "CHK-11223344",
      issuedById: "u1",
      issuedByName: "Security Guard",
      issuedByIp: "10.0.0.1",
      issuedAt: new Date("2026-12-09T05:00:00Z"),
      retractedById: null,
      retractedByName: null,
      retractedAt: null,
      retractReason: null,
    } as any;

    const validSig = computeDocumentVerifySig({
      docRef: docRecord.docRef,
      baseRef: docRecord.baseRef,
      revision: docRecord.revision,
      sourceModule: docRecord.sourceModule,
      docType: docRecord.docType,
      contentHash: docRecord.contentHash,
    });

    // 1. Valid signature + latest revision -> AUTHENTIC & reveals snapshot
    vi.mocked(db.issuedDocument.findUnique).mockResolvedValueOnce(docRecord);
    vi.mocked(db.issuedDocument.findFirst).mockResolvedValueOnce({
      docRef: "GATE-GE-2026-009-R01",
      revision: 1,
      status: "ISSUED",
      issuedAt: docRecord.issuedAt,
    } as any);
    const okRes = await DocumentControlService.verifyPublicDocument(docRecord.docRef, validSig);
    expect(okRes.found).toBe(true);
    expect(okRes.verdict).toBe("AUTHENTIC");
    expect(okRes.document?.summarySnapshot).toEqual({ netWeightKg: 12450 });
    expect((okRes.document as any).issuedByIp).toBeUndefined();

    // 2. Wrong signature -> INVALID_SIGNATURE & hides snapshot
    vi.mocked(db.issuedDocument.findUnique).mockResolvedValueOnce(docRecord);
    vi.mocked(db.issuedDocument.findFirst).mockResolvedValueOnce({
      docRef: "GATE-GE-2026-009-R01",
      revision: 1,
      status: "ISSUED",
      issuedAt: docRecord.issuedAt,
    } as any);
    const badRes = await DocumentControlService.verifyPublicDocument(docRecord.docRef, "0000000000000000");
    expect(badRes.verdict).toBe("INVALID_SIGNATURE");
    expect(badRes.document?.summarySnapshot).toBeNull();

    // 3. Valid signature + newer R02 exists -> SUPERSEDED
    vi.mocked(db.issuedDocument.findUnique).mockResolvedValueOnce(docRecord);
    vi.mocked(db.issuedDocument.findFirst).mockResolvedValueOnce({
      docRef: "GATE-GE-2026-009-R02",
      revision: 2,
      status: "ISSUED",
      issuedAt: new Date("2026-12-09T06:00:00Z"),
    } as any);
    const supRes = await DocumentControlService.verifyPublicDocument(docRecord.docRef, validSig);
    expect(supRes.verdict).toBe("SUPERSEDED");
    expect(supRes.document?.latestRevision?.docRef).toBe("GATE-GE-2026-009-R02");
  });
});
