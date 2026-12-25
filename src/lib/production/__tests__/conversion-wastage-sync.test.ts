import { describe, it, expect } from "vitest";
import {
  formatConversionCompanyDisplay,
  mergeLinkedProductionWithWastageEntries,
} from "../conversion-wastage-sync";
import { calculateConvertexWastageRow } from "@/lib/convertex/convertex-types";
import { calculateValvomaticWastageRow } from "@/lib/valvomatic/valvomatic-types";

describe("formatConversionCompanyDisplay", () => {
  it("combines company and unit cleanly without duplication", () => {
    expect(formatConversionCompanyDisplay("UltraTech", "Roorkee")).toBe(
      "UltraTech - Roorkee"
    );
    expect(formatConversionCompanyDisplay("Ambuja - Ropar", "Ropar")).toBe(
      "Ambuja - Ropar"
    );
    expect(formatConversionCompanyDisplay("Wonder Cement", null)).toBe(
      "Wonder Cement"
    );
    expect(formatConversionCompanyDisplay("", "Unit-1")).toBe("");
  });
});

describe("mergeLinkedProductionWithWastageEntries", () => {
  it("auto-populates empty wastage sheets with all shift Daily Production rolls", () => {
    const emptyBlankRows = [
      calculateConvertexWastageRow({ sequence: 1 }),
      calculateConvertexWastageRow({ sequence: 2 }),
    ];

    const result = mergeLinkedProductionWithWastageEntries({
      existingEntries: emptyBlankRows,
      linkedProductionEntries: [
        {
          rollNumber: "ROL-202612-00110",
          quality: "BVCL/PP/Y/490/76/HC",
          companyName: "BVCL",
          unitName: "Unit-1",
          productionKg: 515,
        },
        {
          rollNumber: "ROL-202612-00111",
          quality: "AMB/PP/WHT/500/76/S1",
          companyName: "Ambuja",
          unitName: "Nalagarh",
          productionKg: 492,
        },
      ],
      calculateRow: calculateConvertexWastageRow,
    });

    expect(result.changed).toBe(true);
    expect(result.addedCount).toBe(2);
    expect(result.updatedCount).toBe(0);
    expect(result.entries).toHaveLength(2);
    expect(result.entries[0]).toMatchObject({
      sequence: 1,
      rollNumber: "ROL-202612-00110",
      quality: "BVCL/PP/Y/490/76/HC",
      companyName: "BVCL - Unit-1",
      productionKg: 515,
      loomWasteKg: 0,
    });
    expect(result.entries[1]).toMatchObject({
      sequence: 2,
      rollNumber: "ROL-202612-00111",
      companyName: "Ambuja - Nalagarh",
      productionKg: 492,
    });
  });

  it("preserves existing logged waste weights while appending newly added production rolls and backfilling companyName", () => {
    const existing = [
      calculateValvomaticWastageRow({
        id: "entry-1",
        sequence: 1,
        rollNumber: "ROL-202612-00110",
        quality: "BVCL/PP/Y/490/76/HC",
        companyName: "",
        productionKg: 500,
        loomWasteKg: 4.5,
        machineWasteKg: 2.5,
        remarks: "Edge trim",
      }),
    ];

    const result = mergeLinkedProductionWithWastageEntries({
      existingEntries: existing,
      linkedProductionEntries: [
        {
          rollNumber: "rol-202612-00110",
          quality: "BVCL/PP/Y/490/76/HC",
          companyName: "BVCL - Unit-1",
          productionKg: 520,
        },
        {
          rollNumber: "ROL-202612-00112",
          quality: "STAR/LPP/WHT/500/58/S1",
          companyName: "Star Cement",
          productionKg: 610,
        },
      ],
      calculateRow: calculateValvomaticWastageRow,
    });

    expect(result.changed).toBe(true);
    expect(result.addedCount).toBe(1);
    expect(result.updatedCount).toBe(1);
    expect(result.entries).toHaveLength(2);
    expect(result.entries[0]).toMatchObject({
      id: "entry-1",
      rollNumber: "ROL-202612-00110",
      companyName: "BVCL - Unit-1",
      productionKg: 520,
      loomWasteKg: 4.5,
      machineWasteKg: 2.5,
      totalWasteKg: 7,
      netProductionKg: 513,
      remarks: "Edge trim",
    });
    expect(result.entries[1]).toMatchObject({
      sequence: 2,
      rollNumber: "ROL-202612-00112",
      quality: "STAR/LPP/WHT/500/58/S1",
      companyName: "Star Cement",
      productionKg: 610,
    });
  });

  it("respects deletedEntryKeys so locally removed rows are not immediately re-injected mid-edit", () => {
    const deleted = new Set<string>(["ROL-202612-00110"]);
    const result = mergeLinkedProductionWithWastageEntries({
      existingEntries: [],
      linkedProductionEntries: [
        {
          rollNumber: "ROL-202612-00110",
          quality: "BVCL/PP/Y/490/76/HC",
          companyName: "BVCL",
          productionKg: 515,
        },
      ],
      calculateRow: calculateConvertexWastageRow,
      deletedEntryKeys: deleted,
    });

    expect(result.changed).toBe(false);
    expect(result.entries).toHaveLength(0);
  });
});
