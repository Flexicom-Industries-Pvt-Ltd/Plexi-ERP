import { describe, it, expect } from "vitest";
import {
  detectA4Orientation,
  sanitizePdfFileName,
  sanitizePrintDocumentTitle,
  prepareIsolatedPrintHtml,
  computeSafePageSlices,
} from "../pdf-export";

describe("pdf-export utilities", () => {
  it("detects A4 landscape vs portrait orientation from @page CSS", () => {
    expect(
      detectA4Orientation("<style>@page { size: A4 landscape; margin: 8mm; }</style>")
    ).toBe("landscape");
    expect(
      detectA4Orientation("<style>@page { size: A4 portrait; margin: 5mm; }</style>")
    ).toBe("portrait");
    expect(detectA4Orientation("<html><body>No page rule</body></html>")).toBe("portrait");
  });

  it("sanitizes filenames cleanly for both PDF download and print titles", () => {
    expect(sanitizePdfFileName("TP-PP-20261220-DAY-R01")).toBe("TP-PP-20261220-DAY-R01.pdf");
    expect(sanitizePdfFileName("Report / #12 (Day).pdf")).toBe("Report_12_Day.pdf");
    expect(sanitizePdfFileName("   ")).toBe("report.pdf");
    expect(sanitizePrintDocumentTitle("TP-PP-20261220-DAY-R01.pdf")).toBe("TP-PP-20261220-DAY-R01");
  });

  it("strips scripts, substitutes compact logo data URI, and qualifies remaining root paths", () => {
    const html = `<html><body><img src="/logo.png" /><img src="/other.png" /><script>alert(1)</script></body></html>`;
    const prepared = prepareIsolatedPrintHtml(
      html,
      "https://plexi-erp.flexicom.in",
      "data:image/png;base64,ABC"
    );
    expect(prepared).toContain('src="data:image/png;base64,ABC"');
    expect(prepared).toContain('src="https://plexi-erp.flexicom.in/other.png"');
    expect(prepared).not.toContain("<script>");
  });

  it("computes page slices without slicing indivisible table rows or footers in half and repeats table thead", () => {
    const blocks = [
      { top: 0, bottom: 120 },
      { top: 120, bottom: 500 },
      { top: 500, bottom: 960 },
      { top: 960, bottom: 1080 }, // straddles maxSliceHeightPx = 1000
      { top: 1080, bottom: 1350 },
    ];
    const tables = [{ top: 80, bottom: 1350, theadTop: 80, theadBottom: 120 }];
    const slices = computeSafePageSlices(1350, 1000, blocks, tables);
    expect(slices.length).toBe(2);
    expect(slices[0].startY).toBe(0);
    expect(slices[0].endY).toBe(960);
    expect(slices[0].repeatingHeader).toBeUndefined();
    expect(slices[1].startY).toBe(960);
    expect(slices[1].endY).toBe(1350);
    expect(slices[1].repeatingHeader).toEqual({ top: 80, height: 40 });
  });

  it("honors explicit CSS page breaks", () => {
    const slices = computeSafePageSlices(1200, 1000, [], [], [600]);
    expect(slices).toEqual([
      { startY: 0, endY: 600, repeatingHeader: undefined },
      { startY: 600, endY: 1200, repeatingHeader: undefined },
    ]);
  });
});
