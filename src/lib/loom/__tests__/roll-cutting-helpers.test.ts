import { describe, expect, it } from "vitest";
import {
  DEFAULT_ROLL_CUTTING_STARTER_ROWS,
  createBlankRollCuttingRow,
  ensureStarterRollCuttingRows,
  isRollCuttingRowPopulated,
  resolveNextSuggestedRollNumber,
} from "../roll-cutting-helpers";

describe("roll-cutting-helpers", () => {
  it("treats freshly created starter blank rows as unpopulated", () => {
    const blank = createBlankRollCuttingRow(1);
    expect(isRollCuttingRowPopulated(blank)).toBe(false);
  });

  it("detects persisted rows and operator-edited rows as populated", () => {
    expect(
      isRollCuttingRowPopulated({
        ...createBlankRollCuttingRow(1),
        id: "db-123",
      })
    ).toBe(true);

    expect(
      isRollCuttingRowPopulated({
        ...createBlankRollCuttingRow(1),
        loomNumber: 12,
      })
    ).toBe(true);

    expect(
      isRollCuttingRowPopulated({
        ...createBlankRollCuttingRow(1),
        grossWeightKg: "48.5",
      })
    ).toBe(true);

    expect(
      isRollCuttingRowPopulated({
        ...createBlankRollCuttingRow(1),
        finalReading: 450,
      })
    ).toBe(true);
  });

  it("pads empty or small sheets to 5 starter rows while preserving existing entries", () => {
    const emptyPadded = ensureStarterRollCuttingRows([]);
    expect(emptyPadded).toHaveLength(DEFAULT_ROLL_CUTTING_STARTER_ROWS);
    expect(emptyPadded.filter(isRollCuttingRowPopulated)).toHaveLength(0);
    expect(emptyPadded.map((r) => r.sequence)).toEqual([1, 2, 3, 4, 5]);

    const partial = ensureStarterRollCuttingRows([
      { ...createBlankRollCuttingRow(1), id: "r1", rollNumber: "ROL-202612-00001", loomNumber: 4 },
    ]);
    expect(partial).toHaveLength(5);
    expect(partial.filter(isRollCuttingRowPopulated)).toHaveLength(1);
    expect(partial[0].rollNumber).toBe("ROL-202612-00001");
  });

  it("allocates unique sequential roll numbers skipping already-assigned local rows", () => {
    const rows = [
      { ...createBlankRollCuttingRow(1), rollNumber: "ROL-202612-00001", loomNumber: 1 },
      { ...createBlankRollCuttingRow(2), rollNumber: "ROL-202612-00002", loomNumber: 2 },
      createBlankRollCuttingRow(3),
    ];

    const res = resolveNextSuggestedRollNumber(rows, "ROL-202612-00001", "2026-12-03");
    expect(res.assignedRollNumber).toBe("ROL-202612-00003");
    expect(res.nextSuggestedRollNumber).toBe("ROL-202612-00004");
  });
});
