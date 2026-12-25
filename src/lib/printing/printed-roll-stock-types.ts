/**
 * Flexicom Central ERP - Printed Roll Stock Data Types & Summary Calculations
 */

export type PrintedStockOrigin = "LAM" | "UNLAM";

export interface PrintedRollStockItem {
  id: string;
  sequence: number;
  rollNumber: string;
  loomNumber: string;
  companyName: string;
  unitName: string;
  partyDisplayName: string;
  grade: string;
  drumSize: string;
  quality: string;
  qualityId?: string | null;
  stockType: PrintedStockOrigin;
  productionMeter: number;
  printMeter: number;
  varianceMeter: number;
  netWeightKg: number;
  avgWeightGsm: number;
  coatingGsm?: number | null;
  date: string;
  shiftName: string;
  machineNo: string;
  operatorName: string;
  supervisorName: string;
  reportId: string;
  status: string;
  remarks: string;
  createdAt?: string;
}

export interface PrintedRollQualityBreakdown {
  quality: string;
  qualityId?: string | null;
  rollsCount: number;
  lamRollsCount: number;
  unlamRollsCount: number;
  totalFabricMeters: number;
  totalPrintMeters: number;
  totalNetWeightKg: number;
  avgWeightGsm: number;
  percentageByWeight: number;
  percentageByRolls: number;
}

export interface PrintedRollStockSummary {
  totalRolls: number;
  lamRollsCount: number;
  unlamRollsCount: number;
  machine1RollsCount: number;
  machine2RollsCount: number;
  totalFabricMeters: number;
  totalPrintMeters: number;
  totalVarianceMeters: number;
  totalNetWeightKg: number;
  avgWeightGsm: number;
  uniqueQualitiesCount: number;
  uniqueCompaniesCount: number;
  qualityBreakdown: PrintedRollQualityBreakdown[];
}

export interface PrintedRollStockApiResponse {
  success: boolean;
  rolls: PrintedRollStockItem[];
  summary: PrintedRollStockSummary;
  availableQualities: Array<{ code: string }>;
  availableShifts: Array<{ id: string; name: string }>;
  availableCompanies: string[];
  availableMachines?: string[];
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function computePrintedRollStockSummary(
  rolls: ReadonlyArray<PrintedRollStockItem>
): PrintedRollStockSummary {
  const totalRolls = rolls.length;
  const lamRollsCount = rolls.filter((r) => r.stockType === "LAM").length;
  const unlamRollsCount = rolls.filter((r) => r.stockType === "UNLAM").length;
  const machine1RollsCount = rolls.filter((r) => (r.machineNo || "Machine-1") !== "Machine-2").length;
  const machine2RollsCount = rolls.filter((r) => (r.machineNo || "Machine-1") === "Machine-2").length;
  const totalFabricMeters = round2(
    rolls.reduce((s, r) => s + (Number(r.productionMeter) || 0), 0)
  );
  const totalPrintMeters = round2(
    rolls.reduce((s, r) => s + (Number(r.printMeter) || 0), 0)
  );
  const totalVarianceMeters = round2(totalPrintMeters - totalFabricMeters);
  const totalNetWeightKg = round2(
    rolls.reduce((s, r) => s + (Number(r.netWeightKg) || 0), 0)
  );
  const avgWeightGsm =
    totalFabricMeters > 0 && totalNetWeightKg > 0
      ? round1((totalNetWeightKg * 1000) / totalFabricMeters)
      : 0;

  const qualityMap = new Map<
    string,
    {
      quality: string;
      qualityId: string | null;
      rollsCount: number;
      lamRollsCount: number;
      unlamRollsCount: number;
      totalFabricMeters: number;
      totalPrintMeters: number;
      totalNetWeightKg: number;
    }
  >();

  for (const r of rolls) {
    const q = (r.quality || "STANDARD").trim() || "STANDARD";
    const existing = qualityMap.get(q);
    if (!existing) {
      qualityMap.set(q, {
        quality: q,
        qualityId: r.qualityId || null,
        rollsCount: 1,
        lamRollsCount: r.stockType === "LAM" ? 1 : 0,
        unlamRollsCount: r.stockType === "UNLAM" ? 1 : 0,
        totalFabricMeters: Number(r.productionMeter) || 0,
        totalPrintMeters: Number(r.printMeter) || 0,
        totalNetWeightKg: Number(r.netWeightKg) || 0,
      });
    } else {
      existing.rollsCount += 1;
      if (r.stockType === "LAM") existing.lamRollsCount += 1;
      else existing.unlamRollsCount += 1;
      existing.totalFabricMeters += Number(r.productionMeter) || 0;
      existing.totalPrintMeters += Number(r.printMeter) || 0;
      existing.totalNetWeightKg += Number(r.netWeightKg) || 0;
    }
  }

  const qualityBreakdown: PrintedRollQualityBreakdown[] = Array.from(
    qualityMap.values()
  )
    .map((q) => ({
      quality: q.quality,
      qualityId: q.qualityId,
      rollsCount: q.rollsCount,
      lamRollsCount: q.lamRollsCount,
      unlamRollsCount: q.unlamRollsCount,
      totalFabricMeters: round2(q.totalFabricMeters),
      totalPrintMeters: round2(q.totalPrintMeters),
      totalNetWeightKg: round2(q.totalNetWeightKg),
      avgWeightGsm:
        q.totalFabricMeters > 0 && q.totalNetWeightKg > 0
          ? round1((q.totalNetWeightKg * 1000) / q.totalFabricMeters)
          : 0,
      percentageByWeight:
        totalNetWeightKg > 0 ? round1((q.totalNetWeightKg / totalNetWeightKg) * 100) : 0,
      percentageByRolls:
        totalRolls > 0 ? round1((q.rollsCount / totalRolls) * 100) : 0,
    }))
    .sort((a, b) => b.totalNetWeightKg - a.totalNetWeightKg || a.quality.localeCompare(b.quality));

  const uniqueCompanies = new Set(
    rolls.map((r) => r.companyName.trim().toUpperCase()).filter(Boolean)
  );

  return {
    totalRolls,
    lamRollsCount,
    unlamRollsCount,
    machine1RollsCount,
    machine2RollsCount,
    totalFabricMeters,
    totalPrintMeters,
    totalVarianceMeters,
    totalNetWeightKg,
    avgWeightGsm,
    uniqueQualitiesCount: qualityBreakdown.length,
    uniqueCompaniesCount: uniqueCompanies.size,
    qualityBreakdown,
  };
}
