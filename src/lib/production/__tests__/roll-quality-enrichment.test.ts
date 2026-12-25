import { describe, expect, it } from "vitest";
import {
  QualityMasterCatalogEntry,
  resolveRollQualityAndParties,
} from "../roll-quality-enrichment";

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
});
