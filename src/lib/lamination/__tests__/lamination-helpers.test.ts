import { describe, expect, it } from "vitest";
import {
  DEFAULT_LAMINATION_STARTER_ROWS,
  createBlankLaminationRow,
  ensureStarterLaminationRows,
  isLaminationEntryPopulated,
} from "../lamination-types";

describe("lamination starter-row helpers", () => {
  it("treats blank starter rows as unpopulated", () => {
    expect(isLaminationEntryPopulated(createBlankLaminationRow(1))).toBe(false);
  });

  it("detects populated lamination rows cleanly", () => {
    expect(
      isLaminationEntryPopulated({
        ...createBlankLaminationRow(1),
        rollNumber: "ROL-202612-00001",
      })
    ).toBe(true);

    expect(
      isLaminationEntryPopulated({
        ...createBlankLaminationRow(1),
        productionMeter: 1200,
      })
    ).toBe(true);
  });

  it("pads empty sheet with 5 starter rows without creating populated data", () => {
    const rows = ensureStarterLaminationRows([]);
    expect(rows).toHaveLength(DEFAULT_LAMINATION_STARTER_ROWS);
    expect(rows.filter(isLaminationEntryPopulated)).toHaveLength(0);
    expect(rows.map((r) => r.sequence)).toEqual([1, 2, 3, 4, 5]);
  });
});
