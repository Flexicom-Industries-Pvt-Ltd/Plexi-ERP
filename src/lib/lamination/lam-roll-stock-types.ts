/**
 * Flexicom Central ERP - Lamination Roll Stock (Lam Roll Stock) Data Types & Calculation Utilities
 */

export interface LamRollStockItem {
  id: string;
  sequence?: number;
  rollNumber: string;
  loomNumber: number;
  size: string;
  quality: string;
  rollMeter: number;
  netWeightBefore: number;
  avgWeightBefore: number;
  productionMeter: number;
  netWeightAfter: number;
  weightDiffKg: number;
  avgWeightAfter: number;
  coating: number;
  remarks: string;
  date: string;
  shiftName: string;
  operatorName: string;
  supervisorName: string;
  contractorName: string;
  reportId: string;
  status: string;
  loomRollCuttingEntryId?: string | null;
  createdAt?: string;
}

export interface LamRollQualityBreakdown {
  quality: string;
  rollsCount: number;
  totalInputMeters: number;
  totalOutputMeters: number;
  totalInputWeightKg: number;
  totalOutputWeightKg: number;
  totalWeightDiffKg: number;
  avgWeightOutPerMeter: number;
  avgCoating: number;
  percentageByWeight: number;
  percentageByRolls: number;
}

export interface LamRollStockSummary {
  totalRolls: number;
  totalInputMeters: number;
  totalOutputMeters: number;
  totalInputWeightKg: number;
  totalOutputWeightKg: number;
  totalWeightDiffKg: number;
  averageWeightOutPerMeter: number;
  avgCoating: number;
  uniqueQualitiesCount: number;
  uniqueLoomsCount: number;
  qualityBreakdown: LamRollQualityBreakdown[];
}

export interface LamRollStockApiResponse {
  success: boolean;
  rolls: LamRollStockItem[];
  summary: LamRollStockSummary;
  availableQualities: Array<{ code: string }>;
  availableShifts: Array<{ id: string; name: string }>;
  availableLooms: number[];
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function computeLamRollStockSummary(rolls: ReadonlyArray<LamRollStockItem>): LamRollStockSummary {
  const totalRolls = rolls.length;
  const totalInputMeters = round2(rolls.reduce((s, r) => s + (Number(r.rollMeter) || 0), 0));
  const totalOutputMeters = round2(rolls.reduce((s, r) => s + (Number(r.productionMeter) || 0), 0));
  const totalInputWeightKg = round2(rolls.reduce((s, r) => s + (Number(r.netWeightBefore) || 0), 0));
  const totalOutputWeightKg = round2(rolls.reduce((s, r) => s + (Number(r.netWeightAfter) || 0), 0));
  const totalWeightDiffKg = round2(totalOutputWeightKg - totalInputWeightKg);

  const averageWeightOutPerMeter =
    totalOutputMeters > 0 && totalOutputWeightKg > 0
      ? round1((totalOutputWeightKg * 1000) / totalOutputMeters)
      : 0;

  const avgCoating =
    totalOutputMeters > 0
      ? round1(((totalOutputWeightKg - totalInputWeightKg) * 1000) / totalOutputMeters)
      : 0;

  const qualityMap = new Map<
    string,
    {
      rollsCount: number;
      inputMeters: number;
      outputMeters: number;
      inputWeightKg: number;
      outputWeightKg: number;
    }
  >();
  const loomsSet = new Set<number>();

  for (const r of rolls) {
    const q = (r.quality || "STANDARD").trim() || "STANDARD";
    const curr = qualityMap.get(q) || {
      rollsCount: 0,
      inputMeters: 0,
      outputMeters: 0,
      inputWeightKg: 0,
      outputWeightKg: 0,
    };
    curr.rollsCount += 1;
    curr.inputMeters += Number(r.rollMeter) || 0;
    curr.outputMeters += Number(r.productionMeter) || 0;
    curr.inputWeightKg += Number(r.netWeightBefore) || 0;
    curr.outputWeightKg += Number(r.netWeightAfter) || 0;
    qualityMap.set(q, curr);

    if (Number(r.loomNumber) > 0) {
      loomsSet.add(Number(r.loomNumber));
    }
  }

  const qualityBreakdown: LamRollQualityBreakdown[] = Array.from(qualityMap.entries())
    .map(([quality, stat]) => {
      const qInMtr = round2(stat.inputMeters);
      const qOutMtr = round2(stat.outputMeters);
      const qInWt = round2(stat.inputWeightKg);
      const qOutWt = round2(stat.outputWeightKg);
      const qDiff = round2(qOutWt - qInWt);
      const avgOut = qOutMtr > 0 && qOutWt > 0 ? round1((qOutWt * 1000) / qOutMtr) : 0;
      const coating = qOutMtr > 0 ? round1(((qOutWt - qInWt) * 1000) / qOutMtr) : 0;
      const pctWeight = totalOutputWeightKg > 0 ? round1((qOutWt / totalOutputWeightKg) * 100) : 0;
      const pctRolls = totalRolls > 0 ? round1((stat.rollsCount / totalRolls) * 100) : 0;

      return {
        quality,
        rollsCount: stat.rollsCount,
        totalInputMeters: qInMtr,
        totalOutputMeters: qOutMtr,
        totalInputWeightKg: qInWt,
        totalOutputWeightKg: qOutWt,
        totalWeightDiffKg: qDiff,
        avgWeightOutPerMeter: avgOut,
        avgCoating: coating,
        percentageByWeight: pctWeight,
        percentageByRolls: pctRolls,
      };
    })
    .sort((a, b) => b.totalOutputWeightKg - a.totalOutputWeightKg || b.rollsCount - a.rollsCount);

  return {
    totalRolls,
    totalInputMeters,
    totalOutputMeters,
    totalInputWeightKg,
    totalOutputWeightKg,
    totalWeightDiffKg,
    averageWeightOutPerMeter,
    avgCoating,
    uniqueQualitiesCount: qualityBreakdown.length,
    uniqueLoomsCount: loomsSet.size,
    qualityBreakdown,
  };
}
