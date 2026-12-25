import { describe, expect, it } from "vitest";
import {
  buildStructuredQualityCode,
  canonicalizeQualityCode,
  formatPartyDisplayName,
  formatSequentialCode,
  getKnownAliasesForCanonical,
  inferTapeTypeFromCode,
  normalizeDestination,
  parseReedSpaceFromCode,
  resolveQualityFromCatalog,
} from "../quality-utils";

describe("quality-utils (Unified Quality Master & Party Master normalization)", () => {
  it("normalizes spelling variants to canonical codes cleanly", () => {
    expect(canonicalizeQualityCode("ULTR/PP/YLO/490/76/S1")).toBe("UTCL/PP/Y/490/76/S1");
    expect(canonicalizeQualityCode("amb/pp/wh/500/76/s1")).toBe("AMB/PP/WHT/500/76/S1");
    expect(canonicalizeQualityCode("AD/LPP/WH/500/64/HC")).toBe("LOCAL/LPP/WHT/500/64/HC");
    expect(canonicalizeQualityCode("UTCL/LPP/YLO/500/67/S1")).toBe("UTCL/LPP/Y/500/67/S1");
  });

  it("collects known aliases for a canonical code without duplicates", () => {
    const aliases = getKnownAliasesForCanonical("AMB/PP/Y/500/76/S1");
    expect(aliases).toContain("AMB/PP/YLO/500/76/S1(NEW)");
    expect(aliases).toContain("AMB/PP/YL/500/76/S1(NEW)");
    expect(aliases).not.toContain("AMB/PP/Y/500/76/S1");
  });

  it("infers tape type and reed space cm from quality code", () => {
    expect(inferTapeTypeFromCode("UTCL/PP/Y/490/76/S1")).toBe("PP");
    expect(inferTapeTypeFromCode("UTCL/LPP/Y/500/67/S1")).toBe("LPP");
    expect(inferTapeTypeFromCode("DEMO/HDPE/500/64/S1")).toBe("HDPE");
    expect(parseReedSpaceFromCode("UTCL/PP/Y/490/76/S1")).toBe(76);
    expect(parseReedSpaceFromCode("LOCAL/LPP/WHT/500/64/HC")).toBe(64);
  });

  it("formats Party-Destination entities enforcing 1 Party = Party + Destination", () => {
    expect(normalizeDestination("  Roorkee  ")).toBe("Roorkee");
    expect(normalizeDestination("")).toBe("Primary Unit");
    expect(formatPartyDisplayName("Ultratech", "Roorkee")).toBe("Ultratech - Roorkee");
    expect(formatPartyDisplayName("Ultratech", "Jalandhar")).toBe("Ultratech - Jalandhar");
    expect(formatSequentialCode("Q", 8, 3)).toBe("Q008");
    expect(formatSequentialCode("PTY-", 12, 3)).toBe("PTY-012");
  });

  it("resolves exact code, canonical alias, or custom alias against Quality catalog", () => {
    const catalog = [
      {
        id: "qm_1",
        qualityId: "Q001",
        code: "UTCL/PP/Y/490/76/S1",
        aliases: ["ULTR/PP/YLO/490/76/S1", "UTCL/PP YL/490/76/S1"],
      },
      {
        id: "qm_2",
        qualityId: "Q002",
        code: "BVCL/LPP/Y/500/67/HC",
        aliases: ["BVCL/LPP/YLO/500/67/HC"],
      },
    ];

    expect(resolveQualityFromCatalog("UTCL/PP/Y/490/76/S1", catalog)?.qualityId).toBe("Q001");
    expect(resolveQualityFromCatalog("ultr/pp/ylo/490/76/s1", catalog)?.qualityId).toBe("Q001");
    expect(resolveQualityFromCatalog("BVCL/LPP/YLO/500/67/HC", catalog)?.qualityId).toBe("Q002");
    expect(resolveQualityFromCatalog("UNKNOWN/CODE", catalog)).toBeNull();
  });

  it("composes structured quality codes from specs cleanly", () => {
    expect(
      buildStructuredQualityCode({
        vendor: "utcl",
        tapeType: "pp",
        colour: "Yellow",
        denier: 490,
        reedSpaceCm: 76,
        grade: "s1",
      })
    ).toBe("UTCL/PP/YL/490/76/S1");
    expect(
      buildStructuredQualityCode({
        vendor: "amb",
        tapeType: "lpp",
        colour: "White",
        denier: 500,
        reedSpaceCm: 64,
      })
    ).toBe("AMB/LPP/WHT/500/64");
  });
});
