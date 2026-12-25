import type { RollLinkedPartyInfo } from "@/lib/production/roll-quality-enrichment";

export interface AvailableConversionRoll {
  id: string;
  rollNumber: string;
  laminationState: "LAM" | "UNLAM";
  quality: string;
  qualityId: string | null;
  denier: number | null;
  colour: string | null;
  size: string | null;
  linkedParties: RollLinkedPartyInfo[];
  companyName: string;
  unitName: string;
  grade: string;
  targetProductionPcs: number | null;
  partyName: string;
  loomNumber: string;
  rollMtr: number;
  netWeight: number;
  avgWeight: number;
  source: "PRINTING";
  sourceDate: string;
  sourceShift: string;
  sourceMachine: string;
}

export interface ConversionRowLike {
  rollNumber: string;
  companyName?: string;
  unitName?: string;
  grade?: string;
  targetProductionPcs?: number;
  quality?: string;
  partyName?: string;
  loomNumber?: string;
  rollMtr: number;
  netWeight: number;
  avgWeight: number;
}

/**
 * Merges a selected Printing roll (with QualityMaster & PartyMaster enrichment) into a Convertex/Valvomatic row.
 * Safe for client components (contains no server/db imports).
 */
export function resolveConversionRollSelection<T extends ConversionRowLike>(
  current: T,
  rollNumber: string,
  selectedRoll?: AvailableConversionRoll
): T {
  if (!selectedRoll) {
    return {
      ...current,
      rollNumber,
    };
  }

  const singleParty =
    selectedRoll.linkedParties && selectedRoll.linkedParties.length === 1
      ? selectedRoll.linkedParties[0]
      : undefined;
  const targetCompany = (current.companyName || selectedRoll.companyName || "").trim();
  const matchingParty =
    targetCompany && selectedRoll.linkedParties?.length
      ? selectedRoll.linkedParties.find(
          (p) => p.companyName.toLowerCase() === targetCompany.toLowerCase()
        ) || singleParty
      : singleParty;

  const resolvedQuality =
    selectedRoll.quality || current.quality || current.partyName || "";

  return {
    ...current,
    rollNumber: selectedRoll.rollNumber,
    quality: resolvedQuality,
    partyName: resolvedQuality,
    loomNumber: selectedRoll.loomNumber || current.loomNumber,
    rollMtr: selectedRoll.rollMtr || current.rollMtr,
    netWeight: selectedRoll.netWeight || current.netWeight,
    avgWeight: selectedRoll.avgWeight || current.avgWeight,
    companyName: current.companyName?.trim()
      ? current.companyName
      : selectedRoll.companyName || matchingParty?.companyName || current.companyName,
    unitName: current.unitName?.trim()
      ? current.unitName
      : selectedRoll.unitName || matchingParty?.unitName || current.unitName,
    grade: current.grade?.trim()
      ? current.grade
      : selectedRoll.grade || matchingParty?.grade || current.grade,
    targetProductionPcs:
      Number(current.targetProductionPcs) > 0
        ? current.targetProductionPcs
        : selectedRoll.targetProductionPcs ||
          (matchingParty?.targetProductionMtrs
            ? Math.round(matchingParty.targetProductionMtrs / 0.6)
            : current.targetProductionPcs),
  };
}
