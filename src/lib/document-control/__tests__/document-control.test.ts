import { describe, it, expect } from "vitest";
import {
  formatRevisionedDocRef,
  sanitizeBaseRef,
  sanitizeSummarySnapshot,
} from "../document-registry";
import { stampControlledPrintHtml } from "../html-stamp";
import { parseDocumentApiResponse } from "../client-issue";

describe("document-registry helpers", () => {
  it("normalizes baseRef cleanly and strips prior revision suffixes", () => {
    expect(sanitizeBaseRef("lam-pr-20261205-day shift-R02")).toBe("LAM-PR-20261205-DAYSHIFT");
    expect(formatRevisionedDocRef("lam-pr-20261205-dayshift", 1)).toBe("LAM-PR-20261205-DAYSHIFT-R01");
    expect(formatRevisionedDocRef("LAM-PR-20261205-DAYSHIFT-R01", 12)).toBe("LAM-PR-20261205-DAYSHIFT-R12");
  });

  it("strips oversized strings and base64 data URIs from summarySnapshot", () => {
    const snap = sanitizeSummarySnapshot({
      rollCount: 14,
      totalKg: 423.45678,
      photo: "data:image/png;base64,iVBORw0KGgoAAA...",
      note: "  clean value  ",
    });

    expect(snap).toEqual({
      rollCount: 14,
      totalKg: 423.457,
      note: "clean value",
    });
  });
});

describe("stampControlledPrintHtml", () => {
  it("replaces un-revisioned baseRef tokens with authoritative docRef and adds footer strip", () => {
    const raw = `<!DOCTYPE html><html><head><title>Doc</title></head><body><div>Doc Ref: CVX-20261205-DAYSHIFT-M1</div></body></html>`;
    const stamped = stampControlledPrintHtml(raw, {
      docRef: "CVX-20261205-DAYSHIFT-M1-R02",
      baseRef: "CVX-20261205-DAYSHIFT-M1",
      revision: 2,
      status: "ISSUED",
      issuedByName: "Debsmit",
      origin: "https://erp.example.com",
    });

    expect(stamped).toContain("Doc Ref: CVX-20261205-DAYSHIFT-M1-R02");
    expect(stamped).toContain("https://erp.example.com/dashboard/documents?ref=CVX-20261205-DAYSHIFT-M1-R02");
    expect(stamped).not.toContain("RETRACTED COPY");
  });

  it("injects diagonal watermark and retraction banner when status is RETRACTED", () => {
    const raw = `<!DOCTYPE html><html><head></head><body><p>LAM-PR-20261205-DAYSHIFT</p></body></html>`;
    const stamped = stampControlledPrintHtml(raw, {
      docRef: "LAM-PR-20261205-DAYSHIFT-R01",
      baseRef: "LAM-PR-20261205-DAYSHIFT",
      revision: 1,
      status: "RETRACTED",
      retractedByName: "QA Head",
      retractReason: "Incorrect net weight",
      retractedAt: "2026-12-05T10:30:00.000Z",
    });

    expect(stamped).toContain("RETRACTED COPY");
    expect(stamped).toContain("RETRACTED DOCUMENT (LAM-PR-20261205-DAYSHIFT-R01)");
    expect(stamped).toContain("Incorrect net weight");
    expect(stamped).toContain("QA Head");
  });
});

describe("parseDocumentApiResponse", () => {
  it("unwraps direct apiSuccess payloads (without success wrapper)", async () => {
    const res = new Response(JSON.stringify({ items: [], pagination: { total: 0 } }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
    const payload = await parseDocumentApiResponse<{ items: unknown[] }>(res, "Fallback");
    expect(payload.items).toEqual([]);
  });

  it("unwraps enveloped { success: true, data } payloads", async () => {
    const res = new Response(JSON.stringify({ success: true, data: { docRef: "CVX-R01" } }), {
      status: 201,
      headers: { "Content-Type": "application/json" },
    });
    const payload = await parseDocumentApiResponse<{ docRef: string }>(res, "Fallback");
    expect(payload.docRef).toBe("CVX-R01");
  });

  it("extracts apiError string message cleanly on non-OK HTTP status", async () => {
    const res = new Response(JSON.stringify({ error: "Forbidden: Insufficient permissions" }), {
      status: 403,
      headers: { "Content-Type": "application/json" },
    });
    await expect(parseDocumentApiResponse(res, "Fallback")).rejects.toThrow(
      "Forbidden: Insufficient permissions"
    );
  });
});
