import { describe, expect, it } from "vitest";
import {
  QualityMasterCatalogEntry,
  resolveRollQualityAndParties,
} from "../roll-quality-enrichment";
import {
  AvailableConversionRoll,
  resolveConversionRollSelection,
} from "../conversion-roll-selection";
import {
  computeConversionProductionStockSummary,
  ConversionStockRawEntry,
  VALVOMATIC_MACHINES,
} from "../conversion-stock-types";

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

  it("aggregates Quality-Wise and Party-Wise conversion production stock in Pieces and Kg", () => {
    const entries: ConversionStockRawEntry[] = [
      {
        id: "e1",
        rollNumber: "ROL-1",
        quality: "UTCL/PP/Y/490/76/S1",
        qualityId: "Q001",
        companyName: "Ultratech",
        unitName: "Roorkee",
        partyDisplayName: "Ultratech - Roorkee",
        productionPcs: 5000,
        productionKg: 450,
        date: "2026-12-25",
        shiftName: "Day Shift",
        machineNo: "Valvomatic-4",
      },
      {
        id: "e2",
        rollNumber: "ROL-2",
        quality: "UTCL/PP/Y/490/76/S1",
        qualityId: "Q001",
        companyName: "Ultratech",
        unitName: "Jalandhar",
        partyDisplayName: "Ultratech - Jalandhar",
        productionPcs: 3000,
        productionKg: 270,
        date: "2026-12-25",
        shiftName: "Night Shift",
        machineNo: "Valvomatic-1",
      },
      {
        id: "e3",
        rollNumber: "ROL-3",
        quality: "AMB/PP/WHT/500/76/S1",
        qualityId: "Q002",
        companyName: "Ultratech",
        unitName: "Roorkee",
        partyDisplayName: "Ultratech - Roorkee",
        productionPcs: 2000,
        productionKg: 280,
        date: "2026-12-25",
        shiftName: "Day Shift",
        machineNo: "Convertex-1",
      },
    ];

    const summary = computeConversionProductionStockSummary(entries);
    expect(VALVOMATIC_MACHINES).toHaveLength(4);
    expect(summary.totalRolls).toBe(3);
    expect(summary.totalPieces).toBe(10000);
    expect(summary.totalKg).toBe(1000);
    expect(summary.uniqueQualitiesCount).toBe(2);
    expect(summary.uniquePartiesCount).toBe(2);
    expect(summary.byQuality[0].qualityId).toBe("Q001");
    expect(summary.byQuality[0].totalPieces).toBe(8000);
    expect(summary.byQuality[0].totalKg).toBe(720);
    expect(summary.byParty[0].partyDisplayName).toBe("Ultratech - Roorkee");
    expect(summary.byParty[0].totalPieces).toBe(7000);
    expect(summary.byParty[0].totalKg).toBe(730);
  });
});
