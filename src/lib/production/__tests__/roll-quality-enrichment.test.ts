import { describe, expect, it } from "vitest";
import {
  QualityMasterCatalogEntry,
  resolveRollQualityAndParties,
} from "../roll-quality-enrichment";
import {
  AvailableConversionRoll,
  resolveConversionRollSelection,
} from "../conversion-available-rolls";

const SAMPLE_CATALOG: QualityMasterCatalogEntry[] = [
  {
    id: "qm_1",
    qualityId: "Q001",
    code: "UTCL/PP/Y/490/76/S1",
    aliases: ["ULTR/PP/YLO/490/76/S1", "UTCL/PP YL/490/76/S1"],
    tapeType: "PP",
    denier: 490,
    tapeWidth: 2.45,
    strength: 5.1,
    eloPercent: 24,
    colour: "Yellow",
    colorGroup: "Yellow",
    bobbinMarking: "BLACK",
    spacerSize: 7.6,
    reedSpaceCm: 76,
    mesh: "10x10",
    permissibleFabAsh: 5.5,
    permissibleTapeAsh: 5.5,
    partyLinks: [
      {
        grade: "OPC / S1",
        drumSize: "620mm",
        targetProductionMtrs: 4200,
        party: {
          id: "p_1",
          partyCode: "PTY-004",
          partyName: "Ultratech",
          destination: "Roorkee",
          displayName: "Ultratech - Roorkee",
        },
      },
      {
        grade: "OPC / S1",
        drumSize: "620mm",
        targetProductionMtrs: 3800,
        party: {
          id: "p_2",
          partyCode: "PTY-005",
          partyName: "Ultratech",
          destination: "Jalandhar",
          displayName: "Ultratech - Jalandhar",
        },
      },
    ],
  },
];

describe("resolveRollQualityAndParties", () => {
  it("resolves canonical Quality ID, specs, size fallback, and linked parties from an alias", () => {
    const resolved = resolveRollQualityAndParties("ULTR/PP/YLO/490/76/S1", SAMPLE_CATALOG);
    expect(resolved.qualityId).toBe("Q001");
    expect(resolved.canonicalQuality).toBe("UTCL/PP/Y/490/76/S1");
    expect(resolved.resolvedSize).toBe("760");
    expect(resolved.denier).toBe(490);
    expect(resolved.colour).toBe("Yellow");
    expect(resolved.linkedParties).toHaveLength(2);
    expect(resolved.linkedParties[0].displayName).toBe("Ultratech - Roorkee");
    expect(resolved.linkedParties[0].targetProductionMtrs).toBe(4200);
  });

  it("falls back safely when a custom quality is not yet registered in QualityMaster", () => {
    const resolved = resolveRollQualityAndParties("CUSTOM/DEMO/500", SAMPLE_CATALOG);
    expect(resolved.qualityId).toBeNull();
    expect(resolved.canonicalQuality).toBe("CUSTOM/DEMO/500");
    expect(resolved.linkedParties).toEqual([]);
  });

  it("auto-populates Quality, Loom, Length, Weight, Avg, and Party specs when selecting a conversion roll", () => {
    const roll: AvailableConversionRoll = {
      id: "prn_1",
      rollNumber: "ROL-202612-00116",
      laminationState: "LAM",
      quality: "UTCL/PP/Y/490/76/S1",
      qualityId: "Q001",
      denier: 490,
      colour: "Yellow",
      size: "760",
      linkedParties: [
        {
          partyId: "p_1",
          partyCode: "PTY-004",
          companyName: "Ultratech",
          unitName: "Roorkee",
          displayName: "Ultratech - Roorkee",
          grade: "OPC / S1",
          drumSize: "620mm",
          targetProductionMtrs: 4200,
        },
      ],
      companyName: "",
      unitName: "",
      grade: "",
      targetProductionPcs: null,
      partyName: "UTCL/PP/Y/490/76/S1",
      loomNumber: "74 S1",
      rollMtr: 5700,
      netWeight: 515,
      avgWeight: 90.4,
      source: "PRINTING",
      sourceDate: "2026-12-25",
      sourceShift: "Day Shift",
      sourceMachine: "Machine-1",
    };

    const blankRow = {
      rollNumber: "",
      companyName: "",
      unitName: "",
      grade: "",
      targetProductionPcs: 0,
      quality: "",
      partyName: "",
      loomNumber: "",
      rollMtr: 0,
      netWeight: 0,
      avgWeight: 0,
    };

    const populated = resolveConversionRollSelection(blankRow, roll.rollNumber, roll);
    expect(populated.rollNumber).toBe("ROL-202612-00116");
    expect(populated.quality).toBe("UTCL/PP/Y/490/76/S1");
    expect(populated.loomNumber).toBe("74 S1");
    expect(populated.rollMtr).toBe(5700);
    expect(populated.netWeight).toBe(515);
    expect(populated.companyName).toBe("Ultratech");
    expect(populated.unitName).toBe("Roorkee");
    expect(populated.grade).toBe("OPC / S1");
    expect(populated.targetProductionPcs).toBe(7000);
  });
});
