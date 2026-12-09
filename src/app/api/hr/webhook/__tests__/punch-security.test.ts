import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "../punch/route";
import { db } from "@/lib/db";
import { AttendanceProcessor } from "@/lib/hr/attendance-processor";
import { getIstDateKey } from "@/lib/hr/ist-time";

vi.mock("@/lib/db", () => ({
  db: {
    biometricDevice: { findUnique: vi.fn() },
    attendancePunch: { findMany: vi.fn(), createMany: vi.fn() },
    $transaction: vi.fn((cb) => cb({
      attendancePunch: { findMany: vi.fn(), createMany: vi.fn() },
    })),
  },
}));

vi.mock("@/lib/hr/attendance-processor", () => ({
  AttendanceProcessor: {
    processDate: vi.fn().mockResolvedValue(undefined),
  },
}));

describe("Biometric Webhook Security & Fail-Closed Validation (ERP-021)", () => {
  const originalSecret = process.env.TIMEWATCH_WEBHOOK_SECRET;
  const originalApiKey = process.env.TIMEWATCH_API_KEY;

  beforeEach(() => {
    process.env.TIMEWATCH_WEBHOOK_SECRET = "test-secret-key-123";
    delete process.env.TIMEWATCH_API_KEY;
  });

  afterEach(() => {
    process.env.TIMEWATCH_WEBHOOK_SECRET = originalSecret;
    process.env.TIMEWATCH_API_KEY = originalApiKey;
    vi.clearAllMocks();
  });

  it("should fail closed (401) if webhook secret is not configured on server", async () => {
    delete process.env.TIMEWATCH_WEBHOOK_SECRET;
    delete process.env.TIMEWATCH_API_KEY;

    const req = new NextRequest("http://localhost:3000/api/hr/webhook/punch", {
      method: "POST",
      headers: { "x-webhook-secret": "test-secret-key-123" },
      body: JSON.stringify([{ UserID: "1001", PunchTime: "2026-11-24 10:00:00" }]),
    });

    const res = await POST(req);
    expect(res.status).toBe(401);
    const json = await res.json();
    expect(json.error).toMatch(/not configured/i);
  });

  it("should reject requests with invalid or missing credentials (401)", async () => {
    const req = new NextRequest("http://localhost:3000/api/hr/webhook/punch", {
      method: "POST",
      headers: { "x-webhook-secret": "wrong-secret" },
      body: JSON.stringify([{ UserID: "1001", PunchTime: "2026-11-24 10:00:00" }]),
    });

    const res = await POST(req);
    expect(res.status).toBe(401);
  });

  it("should reject requests with empty payload (400)", async () => {
    const req = new NextRequest("http://localhost:3000/api/hr/webhook/punch", {
      method: "POST",
      headers: { "x-webhook-secret": "test-secret-key-123" },
      body: JSON.stringify([]),
    });

    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it("should reject excessively large payloads (413)", async () => {
    const hugePayload = Array.from({ length: 501 }, (_, i) => ({
      UserID: `USER-${i}`,
      PunchTime: "2026-11-24 10:00:00",
    }));

    const req = new NextRequest("http://localhost:3000/api/hr/webhook/punch", {
      method: "POST",
      headers: { "x-webhook-secret": "test-secret-key-123" },
      body: JSON.stringify(hugePayload),
    });

    const res = await POST(req);
    expect(res.status).toBe(413);
  });

  it("ingests iAS PAYCODE/INOUT/DD-MM-YYYY punches, caches device lookups, and groups dates in IST", async () => {
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const istDate = getIstDateKey(yesterday);
    const [y, m, d] = istDate.split("-");
    const earlyMorningIasTime = `${d}/${m}/${y} 04:30:00`;
    const eveningIasTime = `${d}/${m}/${y} 20:05:00`;

    vi.mocked(db.biometricDevice.findUnique).mockResolvedValue({
      id: "dev-1",
      name: "IKOLAHA GATE 1",
    } as any);

    const txCreateManyMock = vi.fn().mockResolvedValue({ count: 2 });
    vi.mocked(db.$transaction).mockImplementationOnce(async (cb: any) =>
      cb({
        attendancePunch: {
          findMany: vi.fn().mockResolvedValue([]),
          createMany: txCreateManyMock,
        },
      })
    );

    const req = new NextRequest("http://localhost:3000/api/hr/webhook/punch", {
      method: "POST",
      headers: { "x-webhook-secret": "test-secret-key-123" },
      body: JSON.stringify([
        {
          PAYCODE: "1024",
          EMPNAME: "Ramesh Kumar",
          OFFICEPUNCH: earlyMorningIasTime,
          INOUT: "I",
          DeviceID: "TIPL596070524125",
          DeviceName: "IKOLAHA GATE 1",
        },
        {
          PAYCODE: "1024",
          EMPNAME: "Ramesh Kumar",
          OFFICEPUNCH: eveningIasTime,
          INOUT: "O",
          DeviceID: "TIPL596070524125",
          DeviceName: "IKOLAHA GATE 1",
        },
      ]),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.count).toBe(2);

    // Device lookup should be cached once per request for duplicate serial
    expect(db.biometricDevice.findUnique).toHaveBeenCalledTimes(1);

    // Direction "I" -> "IN", "O" -> "OUT", and IST calendar date preserved
    expect(txCreateManyMock).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          employeeCode: "1024",
          employeeName: "Ramesh Kumar",
          direction: "IN",
          deviceId: "dev-1",
        }),
        expect.objectContaining({
          employeeCode: "1024",
          direction: "OUT",
        }),
      ],
    });
    expect(AttendanceProcessor.processDate).toHaveBeenCalledWith(istDate);
  });

  it("deduplicates punches within +-45 seconds inside the same batch and against existing records", async () => {
    const baseMs = Date.now() - 2 * 60 * 60 * 1000;
    const t1 = new Date(baseMs).toISOString();
    const t2WithinWindow = new Date(baseMs + 20_000).toISOString();
    const t3OutsideWindow = new Date(baseMs + 120_000).toISOString();

    vi.mocked(db.biometricDevice.findUnique).mockResolvedValue(null);
    const txCreateManyMock = vi.fn().mockResolvedValue({ count: 1 });
    vi.mocked(db.$transaction).mockImplementationOnce(async (cb: any) =>
      cb({
        attendancePunch: {
          findMany: vi.fn().mockResolvedValue([
            { employeeCode: "1024", punchTime: new Date(baseMs) },
          ]),
          createMany: txCreateManyMock,
        },
      })
    );

    const req = new NextRequest("http://localhost:3000/api/hr/webhook/punch", {
      method: "POST",
      headers: { "x-webhook-secret": "test-secret-key-123" },
      body: JSON.stringify([
        { UserID: "1024", PunchTime: t1 },
        { UserID: "1024", PunchTime: t2WithinWindow },
        { UserID: "1024", PunchTime: t3OutsideWindow },
      ]),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.count).toBe(1);
    expect(txCreateManyMock).toHaveBeenCalledWith({
      data: [expect.objectContaining({ employeeCode: "1024" })],
    });
  });
});
