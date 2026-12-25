import { describe, expect, it } from "vitest";
import {
  buildDataCentreBaseRef,
  generateDataCentrePrintHtml,
} from "../export-print";

describe("Data Centre Print & PDF/Excel Export helpers", () => {
  it("builds consistent Document Control base refs for Data Centre sub-modules", () => {
    expect(buildDataCentreBaseRef("QUALITY-MASTER", "2026-12-25")).toBe(
      "DC-QUALITY-MASTER-20261225"
    );
    expect(buildDataCentreBaseRef("party master", "2026-12-25")).toBe(
      "DC-PARTY-MASTER-20261225"
    );
  });

  it("renders valid isolated monochrome A4 HTML with Flexicom header, KPIs, and XSS escaping", () => {
    const html = generateDataCentrePrintHtml({
      moduleKey: "QUALITY-MASTER",
      title: "Canonical Quality Master",
      columns: [
        { key: "qualityId", label: "ID", getValue: (r) => r.id },
        { key: "code", label: "Code", getValue: (r) => r.code },
      ],
      rows: [{ id: "Q001", code: "UTCL/PP/Y/490/76/S1 & <Test>" }],
      summaryStats: [{ label: "Total Qualities", value: 45 }],
    });

    expect(html).toContain("Flexicom Industries Pvt. Ltd.");
    expect(html).toContain("Canonical Quality Master");
    expect(html).toContain("size: A4 portrait;");
    expect(html).toContain("Q001");
    expect(html).toContain("UTCL/PP/Y/490/76/S1 &amp; &lt;Test&gt;");
    expect(html).toContain("Prepared By (Data Admin)");
  });
});
