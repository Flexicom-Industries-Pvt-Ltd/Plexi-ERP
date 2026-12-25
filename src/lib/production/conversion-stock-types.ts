/**
 * Shared client-safe types & pure aggregation for Convertex & Valvomatic Production Stock
 * (Quality-Wise and Party-Wise stock in Kg & Pieces).
 */

export type ConversionDivision = "CONVERTEX" | "VALVOMATIC";

export const CONVERTEX_MACHINES = [
  "Convertex-1",
  "Convertex-2",
  "Convertex-3",
] as const;

export const VALVOMATIC_MACHINES = [
  "Valvomatic-1",
  "Valvomatic-2",
  "Valvomatic-3",
  "Valvomatic-4",
] as const;

export interface ConversionStockRawEntry {
  id: string;
  rollNumber: string;
  quality: string;
  qualityId?: string | null;
  companyName: string;
  unitName: string;
  partyDisplayName: string;
  productionPcs: number;
  productionKg: number;
  date: string;
  shiftName: string;
  machineNo: string;
}

export interface ConversionQualityStockItem {
  qualityId?: string | null;
  quality: string;
  rollsCount: number;
  partiesCount: number;
  totalPieces: number;
  totalKg: number;
  shareByKgPct: number;
  shareByPiecesPct: number;
}

export interface ConversionPartyStockItem {
  companyName: string;
  unitName: string;
  partyDisplayName: string;
  qualitiesCount: number;
  rollsCount: number;
  totalPieces: number;
  totalKg: number;
  shareByKgPct: number;
  shareByPiecesPct: number;
}

export interface ConversionProductionStockSummary {
  totalRolls: number;
  totalPieces: number;
  totalKg: number;
  uniqueQualitiesCount: number;
  uniquePartiesCount: number;
  byQuality: ConversionQualityStockItem[];
  byParty: ConversionPartyStockItem[];
}

export interface ConversionProductionStockApiResponse {
  success: boolean;
  division: ConversionDivision;
  summary: ConversionProductionStockSummary;
  availableQualities: Array<{ code: string }>;
  availableParties: string[];
  availableShifts: Array<{ id: string; name: string }>;
  availableMachines: string[];
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Aggregates Convertex/Valvomatic bag production entries into Quality-Wise and Party-Wise stock
 * measured in both Kg and Pieces.
 */
export function computeConversionProductionStockSummary(
  entries: ReadonlyArray<ConversionStockRawEntry>
): ConversionProductionStockSummary {
  let totalRolls = 0;
  let totalPieces = 0;
  let totalKg = 0;

  const qualityMap = new Map<
    string,
    {
      qualityId: string | null;
      quality: string;
      rollsCount: number;
      parties: Set<string>;
      totalPieces: number;
      totalKg: number;
    }
  >();

  const partyMap = new Map<
    string,
    {
      companyName: string;
      unitName: string;
      partyDisplayName: string;
      qualities: Set<string>;
      rollsCount: number;
      totalPieces: number;
      totalKg: number;
    }
  >();

  for (const e of entries) {
    const pcs = Math.round(Number(e.productionPcs) || 0);
    const kg = Number(e.productionKg) || 0;
    const hasStock = pcs > 0 || kg > 0;
    if (!hasStock) continue;

    totalRolls += 1;
    totalPieces += pcs;
    totalKg += kg;

    const qualityName = (e.quality || "STANDARD").trim() || "STANDARD";
    const qualityKey = qualityName.toUpperCase();
    const partyDisplay = (e.partyDisplayName || e.companyName || "Unassigned").trim() || "Unassigned";
    const companyName = (e.companyName || "Unassigned").trim() || "Unassigned";
    const unitName = (e.unitName || "").trim();
    const partyKey = `${companyName.toUpperCase()}|||${unitName.toUpperCase()}`;

    const qBucket = qualityMap.get(qualityKey);
    if (!qBucket) {
      const parties = new Set<string>();
      if (partyDisplay !== "Unassigned") parties.add(partyKey);
      qualityMap.set(qualityKey, {
        qualityId: e.qualityId || null,
        quality: qualityName,
        rollsCount: 1,
        parties,
        totalPieces: pcs,
        totalKg: kg,
      });
    } else {
      qBucket.rollsCount += 1;
      if (!qBucket.qualityId && e.qualityId) qBucket.qualityId = e.qualityId;
      if (partyDisplay !== "Unassigned") qBucket.parties.add(partyKey);
      qBucket.totalPieces += pcs;
      qBucket.totalKg += kg;
    }

    const pBucket = partyMap.get(partyKey);
    if (!pBucket) {
      partyMap.set(partyKey, {
        companyName,
        unitName,
        partyDisplayName: partyDisplay,
        qualities: new Set([qualityKey]),
        rollsCount: 1,
        totalPieces: pcs,
        totalKg: kg,
      });
    } else {
      pBucket.rollsCount += 1;
      pBucket.qualities.add(qualityKey);
      pBucket.totalPieces += pcs;
      pBucket.totalKg += kg;
    }
  }

  const roundedTotalKg = round2(totalKg);

  const byQuality: ConversionQualityStockItem[] = Array.from(qualityMap.values())
    .map((q) => ({
      qualityId: q.qualityId,
      quality: q.quality,
      rollsCount: q.rollsCount,
      partiesCount: q.parties.size,
      totalPieces: q.totalPieces,
      totalKg: round2(q.totalKg),
      shareByKgPct: roundedTotalKg > 0 ? round1((q.totalKg / roundedTotalKg) * 100) : 0,
      shareByPiecesPct: totalPieces > 0 ? round1((q.totalPieces / totalPieces) * 100) : 0,
    }))
    .sort((a, b) => b.totalKg - a.totalKg || b.totalPieces - a.totalPieces || a.quality.localeCompare(b.quality));

  const byParty: ConversionPartyStockItem[] = Array.from(partyMap.values())
    .map((p) => ({
      companyName: p.companyName,
      unitName: p.unitName,
      partyDisplayName: p.partyDisplayName,
      qualitiesCount: p.qualities.size,
      rollsCount: p.rollsCount,
      totalPieces: p.totalPieces,
      totalKg: round2(p.totalKg),
      shareByKgPct: roundedTotalKg > 0 ? round1((p.totalKg / roundedTotalKg) * 100) : 0,
      shareByPiecesPct: totalPieces > 0 ? round1((p.totalPieces / totalPieces) * 100) : 0,
    }))
    .sort((a, b) => b.totalKg - a.totalKg || b.totalPieces - a.totalPieces || a.partyDisplayName.localeCompare(b.partyDisplayName));

  return {
    totalRolls,
    totalPieces,
    totalKg: roundedTotalKg,
    uniqueQualitiesCount: byQuality.length,
    uniquePartiesCount: byParty.length,
    byQuality,
    byParty,
  };
}
