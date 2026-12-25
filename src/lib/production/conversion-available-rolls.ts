import { db } from "@/lib/db";
import { normalizeRollNumberKey } from "@/lib/lamination/roll-stock-sync";
import {
  loadQualityPartyCatalog,
  resolveRollQualityAndParties,
  RollLinkedPartyInfo,
} from "@/lib/production/roll-quality-enrichment";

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

export async function loadAvailableConversionRolls(options?: {
  search?: string;
  limit?: number;
}): Promise<AvailableConversionRoll[]> {
  const search = (options?.search || "").trim();
  const take = Math.min(Math.max(Number(options?.limit) || 400, 1), 600);

  const where: any = {
    rollNumber: { not: "" },
  };
  if (search) {
    where.OR = [
      { rollNumber: { contains: search, mode: "insensitive" } },
      { companyName: { contains: search, mode: "insensitive" } },
      { unitName: { contains: search, mode: "insensitive" } },
      { quality: { contains: search, mode: "insensitive" } },
    ];
  }

  const [printingEntries, lamEntries, catalog] = await Promise.all([
    db.printingDailyReportEntry.findMany({
      where,
      include: {
        report: {
          select: {
            date: true,
            shiftName: true,
            machineNo: true,
          },
        },
      },
      orderBy: [{ report: { date: "desc" } }, { createdAt: "desc" }],
      take,
    }),
    db.laminationProductionEntry.findMany({
      where: { rollNumber: { not: "" } },
      select: { rollNumber: true },
    }),
    loadQualityPartyCatalog(),
  ]);

  const lamRollKeys = new Set<string>();
  for (const le of lamEntries) {
    const key = normalizeRollNumberKey(le.rollNumber);
    if (key) lamRollKeys.add(key);
  }

  const seenRollKeys = new Set<string>();
  const rolls: AvailableConversionRoll[] = [];

  for (const p of printingEntries) {
    const rn = (p.rollNumber || "").trim();
    if (!rn) continue;
    const normKey = normalizeRollNumberKey(rn);
    if (seenRollKeys.has(normKey)) continue;
    seenRollKeys.add(normKey);

    const rollMtr = Number(p.printMeter) || Number(p.productionMeter) || 0;
    const netWeight = Number(p.netWeight) || 0;
    const avg =
      rollMtr > 0 && netWeight > 0
        ? (netWeight / rollMtr) * 1000
        : Number(p.avgWeight) || 0;
    const resolved = resolveRollQualityAndParties(p.quality, catalog);
    const singleLinked =
      resolved.linkedParties.length === 1 ? resolved.linkedParties[0] : undefined;

    const companyName = (p.companyName || singleLinked?.companyName || "").trim();
    const unitName = (p.unitName || singleLinked?.unitName || "").trim();
    const grade = (p.grade || singleLinked?.grade || "").trim();
    const targetMtrs =
      Number(p.targetProductionMtrs) ||
      Number(singleLinked?.targetProductionMtrs) ||
      0;

    rolls.push({
      id: p.id,
      rollNumber: rn,
      laminationState: lamRollKeys.has(normKey) ? "LAM" : "UNLAM",
      quality: resolved.canonicalQuality,
      qualityId: resolved.qualityId,
      denier: resolved.denier,
      colour: resolved.colour,
      size: resolved.resolvedSize,
      linkedParties: resolved.linkedParties,
      companyName,
      unitName,
      grade,
      targetProductionPcs: targetMtrs > 0 ? Math.round(targetMtrs / 0.6) : null,
      partyName: companyName || resolved.canonicalQuality,
      loomNumber: p.loomNumber || "",
      rollMtr: Math.round(rollMtr * 100) / 100,
      netWeight: Math.round(netWeight * 100) / 100,
      avgWeight: Math.round(avg * 100) / 100,
      source: "PRINTING",
      sourceDate: p.report?.date || "",
      sourceShift: p.report?.shiftName || "",
      sourceMachine: p.report?.machineNo || "Machine-1",
    });
  }

  return rolls;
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
