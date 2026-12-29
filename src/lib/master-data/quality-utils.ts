/**
 * Client-safe Quality Master & Party Master normalization helpers.
 * No database or server-only imports so both API routes and Client Components share one source of truth.
 */

export const QUALITY_ALIAS_TO_CANONICAL: Record<string, string> = {
  "AMB/PP/YLO/500/76/S1(NEW)": "AMB/PP/Y/500/76/S1",
  "AMB/PP/YL/500/76/S1(NEW)": "AMB/PP/Y/500/76/S1",
  "BVCL/LPP/YLO/500/67/HC": "BVCL/LPP/Y/500/67/HC",
  "BVCL/LPP/YL/500/67/HC": "BVCL/LPP/Y/500/67/HC",
  "AMB/PP/WH/500/76/S1": "AMB/PP/WHT/500/76/S1",
  "AMB/NVCO/LPP/WH/500/64/S1": "AMB-NVCO/LPP/WHT/500/64/S1",
  "ULTR/PP/YLO/490/76/S1": "UTCL/PP/Y/490/76/S1",
  "UTCL/PP YL/490/76/S1": "UTCL/PP/Y/490/76/S1",
  "AD/LPP/WH/500/64/HC": "LOCAL/LPP/WHT/500/64/HC",
  "LOCAL/AD/LPP/WH/500/64/HC": "LOCAL/LPP/WHT/500/64/HC",
  "BVCL/PP/YLO/490/75.5/HC": "BVCL/PP/Y/490/76/HC",
  "BVCL/PP YL/490/76/HC": "BVCL/PP/Y/490/76/HC",
  "STAR/LPP/WH/500/58/S1": "STAR/LPP/WHT/500/58/S1",
  "STYM/LPP/YLO/500/64/HC": "STYM/LPP/YL/500/64/HC",
  "STYM/LPP/ YL/500/64/HC": "STYM/LPP/YL/500/64/HC",
  "SAIFCO/PP/WH/490/75/S1": "SAIFCO/PP/WHT/490/75/S1",
  "TOP/PP/WH/500/76/HC": "TOP/PP/WHT/500/76/HC",
  "TOP/PP/WHT/76/500/HC": "TOP/PP/WHT/500/76/HC",
  "TOP/LPP/WH/500/64/HC": "TOP/LPP/WHT/500/64/HC",
  "UTCL/LPP/YLO/500/67/S1": "UTCL/LPP/Y/500/67/S1",
  "UTCL/LPP/ YL/500/67/S1": "UTCL/LPP/Y/500/67/S1",
  "WOND/LPP/WH/500/67/S1": "WOND/LPP/WHT/500/67/S1",
  "FENA/PP/WH/620/76/S1": "FENA/PP/WHT/620/76/S1",
  "GYPM/LPP/WH/500/56/HC": "GYP/LPP/WHT/500/56/HC",
  "GYPM/RED/LPP/500/56/HC": "GYP/LPP/RED/500/56/HC",
  "GYPM/LPP/YLO/500/56/HC": "GYP/LPP/YL/500/56/HC",
  "JSW/PP/ORENGE/500/76/S1": "JSW/PP/ORANGE/500/76/S1",
  "CCI/PP/YLO/480/77/HC": "CCI/PP/Y/480/76/HC",
  "CCI/PP/YLO/480/77/S1": "CCI/PP/Y/480/76/S1",
  "CCI/PP/YL/480/77/HC": "CCI/PP/Y/480/76/HC",
  "CCI/PP/YL/480/77/S1": "CCI/PP/Y/480/76/S1",
  "ADD/LPP/WHT/500/63.5": "LOCAL/LPP/WHT/500/64/HC",
  "ADD/LPP/WHT/500/64/HC": "LOCAL/LPP/WHT/500/64/HC",
  "BVCL/LPP/YL/500/67": "BVCL/LPP/Y/500/67/HC",
  "BVCL/PP/YL/490/75.5": "BVCL/PP/Y/490/76/HC",
  "BVCL/PP/YL/490/75.5/HC": "BVCL/PP/Y/490/76/HC",
  "BVCL/PP/YL/490/76/HC": "BVCL/PP/Y/490/76/HC",
  "UTCL/PP/YL/490/75/HC": "BVCL/PP/Y/490/76/HC",
  "UTCL/PP/YL/490/76/S1": "UTCL/PP/Y/490/76/S1",
  "ULTRA/PP/YL/490/76": "UTCL/PP/Y/490/76/S1",
  "ULTRA/LPP/YL/500/67": "UTCL/LPP/Y/500/67/S1",
  "ULTRA/LPP/YL/500/67/S1": "UTCL/LPP/Y/500/67/S1",
  "ULTRA/LPP/YL/500/69/S1": "UTCL/LPP/Y/500/69/S1",
  "ULTRA/LPP/YL/660/83/CP": "UTCL/LPP/Y/660/83/CP",
  "ULTRA/LPP/YL/660/89/CP": "UTCL/LPP/YLO/660/89/CP",
  "UTCL/LPP/YLO/660/89": "UTCL/LPP/YLO/660/89/CP",
  "CMN/ADD/LPP/WHT/660/83/CP": "CMN/LPP/WH/660/83/CP",
  "CMN/LPP/WHT/660/83/CP": "CMN/LPP/WH/660/83/CP",
  "CMN/LPP/WHT/660/83/CP/TUBE": "CMN/LPP/WH/660/83/CP",
  "FEERUS/ADD/LPP/WHT/450/57/S1": "FERRUS/LPP/WH/450/57/S1",
  "FEERUS/LPP/WHT/450/57/S1": "FERRUS/LPP/WH/450/57/S1",
  "GRADE B MIX": 'GRADE "B"',
  "GYP/LPP/500/HC": "GYP/LPP/YL/500/56/HC",
  "GYP/LPP/YL/500/56": "GYP/LPP/YL/500/56/HC",
  "MAHARAJA/LPP/W+R/480/52": "MAHA/LPP/W+R/480/52",
  "MAHARAJA/LPP/W+R/500/56": "MAHA/LPP/W+R/500/56",
  "MAHARAJA/LPP/WHT/450/49": "MAHA/LPP/WH/450/49",
  "MAHARAJA/LPP/WHT/480/52": "MAHA/LPP/WH/480/52",
  "NUVOCO/LPP/WHT/500/64": "AMB-NVCO/LPP/WHT/500/64/S1",
  "NVCO/LPP/WHT/500/64/S1": "AMB-NVCO/LPP/WHT/500/64/S1",
  "SAIFCO/PP/WHT/500/75/S1": "SAIFCO/PP/WHT/490/75/S1",
  "SHREE/PP/W+O/450/S1": "SHREE/PP/W+ORN/490/75/S1",
  "STAR/LPP/WHT/500/64/S1": "STAR/LPP/WH/500/64/S1",
  "STRL/PP/W/660/72/HC": "STRL/PP/WH/660/72/HC",
  "STYM/LPP/YLO/500/64": "STYM/LPP/YL/500/64/HC",
  "TOP/LPP/WHT/500/64": "TOP/LPP/WHT/500/64/HC",
  "TOP/PP/WHT/500/76": "TOP/PP/WHT/500/76/HC",
  "UMA/BRIJ/ORNG/490/72/HC": "UMABRIJ/PP/ORENGE/490/72/HC",
  "UMA/PP/BRIJ/ORNG/490/72/HC": "UMABRIJ/PP/ORENGE/490/72/HC",
  "WNDR/LPP/WHT/500/67/S1": "WOND/LPP/WHT/500/67/S1",
  "BIS/SAMPLE/PP/W/485/77/S1": "BIS/SAMPLE/PP/WHT/485/77/S1",
  "GRADE-B MIX": 'GRADE "B"',
  "SAIFCO/PP/W/490/75/S1": "SAIFCO/PP/WHT/490/75/S1",
  "JSW/PP/OR/500/76/S1": "JSW/PP/ORANGE/500/76/S1",
  "AMB/PP/W/500/76/S1": "AMB/PP/WHT/500/76/S1",
  "NOVOCO/LPP/W/500/64/S1": "AMB-NVCO/LPP/WHT/500/64/S1",
  "TOP/LPP/W/500/64/S1": "TOP/LPP/WHT/500/64/HC",
  "AD/LPP/W/500/64/HC": "LOCAL/LPP/WHT/500/64/HC",
  "UTCL/LPP/YL/500/67/S1": "UTCL/LPP/Y/500/67/S1",
  "STAR/LPP/W/500/64/S1": "STAR/LPP/WH/500/64/S1",
  "GYM/LPP/RED/500/56/HC": "GYP/LPP/RED/500/56/HC",
  "AMB/PP/YL/500/76/S1": "AMB/PP/Y/500/76/S1",
  "BVCL/PP/YL/500/75.5/HC": "BVCL/PP/Y/490/76/HC",
};

const UPPER_ALIAS_MAP = new Map<string, string>(
  Object.entries(QUALITY_ALIAS_TO_CANONICAL).map(([k, v]) => [k.trim().toUpperCase(), v])
);

export function canonicalizeQualityCode(raw?: string | null): string {
  const trimmed = (raw || "").trim();
  if (!trimmed) return "";
  return UPPER_ALIAS_MAP.get(trimmed.toUpperCase()) || trimmed;
}

export function getKnownAliasesForCanonical(canonicalCode: string): string[] {
  const norm = canonicalCode.trim().toUpperCase();
  const out: string[] = [];
  for (const [alias, target] of Object.entries(QUALITY_ALIAS_TO_CANONICAL)) {
    if (target.toUpperCase() === norm && alias.toUpperCase() !== norm) {
      out.push(alias);
    }
  }
  return out;
}

export function inferTapeTypeFromCode(code: string): "PP" | "LPP" | "HDPE" | "SCRAP" {
  const upper = (code || "").toUpperCase();
  if (upper.includes("/LPP/") || upper.includes("/LPP ")) return "LPP";
  if (upper.includes("/HDPE/")) return "HDPE";
  if (upper.includes("GRADE")) return "SCRAP";
  return "PP";
}

export function parseReedSpaceFromCode(code: string): number | null {
  const match = (code || "").match(/\/(\d{3})\/(\d+(?:\.\d+)?)\//);
  if (!match) return null;
  const val = Number(match[2]);
  return Number.isFinite(val) ? val : null;
}

export function formatPartyDisplayName(partyName: string, destination: string): string {
  const p = (partyName || "").trim();
  const d = (destination || "").trim() || "Primary Unit";
  return `${p} - ${d}`;
}

export function normalizeDestination(destination?: string | null): string {
  const d = (destination || "").trim();
  return d || "Primary Unit";
}

export function formatSequentialCode(prefix: string, n: number, padLength = 3): string {
  return `${prefix}${String(Math.max(1, n)).padStart(padLength, "0")}`;
}

/**
 * Composes a standardized specification code (e.g. "UTCL/PP/WHT/500/76/S1") from quality attributes.
 */
export function buildStructuredQualityCode(params: {
  vendor?: string | null;
  tapeType?: string | null;
  colour?: string | null;
  denier?: number | string | null;
  reedSpaceCm?: number | string | null;
  grade?: string | null;
}): string {
  const cleanToken = (v?: string | number | null) =>
    v !== undefined && v !== null ? String(v).trim().toUpperCase().replace(/\s+/g, "") : "";

  const colorToken = (raw?: string | null) => {
    const c = cleanToken(raw);
    if (!c) return "";
    if (c === "WHITE" || c === "WHT") return "WHT";
    if (c === "YELLOW" || c === "YLO" || c === "YL") return "YL";
    return c;
  };

  const parts = [
    cleanToken(params.vendor),
    cleanToken(params.tapeType || "PP"),
    colorToken(params.colour),
    cleanToken(params.denier),
    cleanToken(params.reedSpaceCm),
    cleanToken(params.grade),
  ].filter(Boolean);

  return parts.join("/");
}

export interface QualityLike {
  id?: string;
  qualityId?: string | null;
  code: string;
  aliases?: string[] | null;
}

/**
 * Resolves a raw quality string against QualityMaster / Recipe records using exact code,
 * canonical alias normalization, or custom aliases stored on QualityMaster.
 */
export function resolveQualityFromCatalog<T extends QualityLike>(
  rawCode: string | null | undefined,
  catalog: ReadonlyArray<T>
): T | null {
  const raw = (rawCode || "").trim();
  if (!raw || !Array.isArray(catalog) || catalog.length === 0) return null;

  const rawUpper = raw.toUpperCase();
  const canonicalUpper = canonicalizeQualityCode(raw).toUpperCase();

  for (const item of catalog) {
    if (item.code.trim().toUpperCase() === rawUpper) return item;
  }
  for (const item of catalog) {
    if (item.code.trim().toUpperCase() === canonicalUpper) return item;
  }
  for (const item of catalog) {
    const aliases = item.aliases || [];
    if (
      aliases.some(
        (a: string) =>
          a.trim().toUpperCase() === rawUpper ||
          a.trim().toUpperCase() === canonicalUpper
      )
    ) {
      return item;
    }
  }
  return null;
}
