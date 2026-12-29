import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "../route";
import fs from "fs";

describe("Mobile Android APK Download API Route", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("returns metadata JSON when format=json query parameter is passed", async () => {
    const req = new NextRequest("http://localhost:3000/api/mobile/download?format=json");
    const res = await GET(req);

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.available).toBe(true);
    expect(data.platform).toBe("android");
    expect(data.filename).toBe("Plexi-ERP.apk");
    expect(data.publisher).toBe("Flexicom Industries Pvt. Ltd.");
  });

  it("streams upstream release APK same-origin when local binary is absent", async () => {
    vi.spyOn(fs, "existsSync").mockReturnValue(false);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(new Uint8Array([0x50, 0x4b, 0x03, 0x04]), {
        status: 200,
        headers: { "content-length": "4" },
      })
    );

    const req = new NextRequest("http://localhost:3000/api/mobile/download");
    const res = await GET(req);

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/vnd.android.package-archive");
    expect(res.headers.get("Content-Disposition")).toContain('filename="Plexi-ERP.apk"');
    expect(res.headers.get("Content-Length")).toBe("4");
  });

  it("falls back to 302 redirect if upstream fetch fails non-ok", async () => {
    vi.spyOn(fs, "existsSync").mockReturnValue(false);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 502 }));

    const req = new NextRequest("http://localhost:3000/api/mobile/download");
    const res = await GET(req);

    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toContain("Plexi-ERP.apk");
  });

  it("streams APK binary when present in public/downloads", async () => {
    const mockBuffer = Buffer.from("PK\x03\x04 mock apk");
    vi.spyOn(fs, "existsSync").mockImplementation((p) => {
      return typeof p === "string" && p.includes("Plexi-ERP.apk");
    });
    vi.spyOn(fs, "readFileSync").mockReturnValue(mockBuffer);

    const req = new NextRequest("http://localhost:3000/api/mobile/download");
    const res = await GET(req);

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/vnd.android.package-archive");
    expect(res.headers.get("Content-Disposition")).toContain('attachment; filename="Plexi-ERP.apk"');
  });
});
