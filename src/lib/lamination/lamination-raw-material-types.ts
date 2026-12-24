export type LaminationRawMaterialType = "BODY" | "PATCH";

export function normalizeLaminationRawMaterialType(
  value?: string | null
): LaminationRawMaterialType {
  return typeof value === "string" && value.trim().toUpperCase() === "PATCH"
    ? "PATCH"
    : "BODY";
}

export function getLaminationRawMaterialLabel(
  materialType?: LaminationRawMaterialType | string | null
): "Body" | "Patch" {
  return normalizeLaminationRawMaterialType(materialType) === "PATCH" ? "Patch" : "Body";
}

export interface LaminationRawMaterialItem {
  id: string;
  name: string;
  code?: string | null;
  percentage: number;
  unit: string;
  sequence: number;
  isActive: boolean;
  remarks?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface RawMaterialEntryItem {
  id?: string;
  rawMaterialId?: string | null;
  materialName: string;
  percentage: number;
  manualKg: number;
  machineKg: number;
  diffKg: number;
  sequence: number;
  remarks?: string | null;
}

export interface LaminationRawMaterialReportData {
  id?: string;
  date: string;
  shiftName: string;
  materialType?: LaminationRawMaterialType;
  operatorName?: string | null;
  supervisorName?: string | null;
  manualTotalKg: number;
  machineTotalKg: number;
  diffTotalKg: number;
  status: "DRAFT" | "SUBMITTED" | "APPROVED";
  remarks?: string | null;
  entries: RawMaterialEntryItem[];
  createdAt?: string;
  updatedAt?: string;
}

export interface LaminationRawMaterialTotals {
  manualTotalKg: number;
  machineTotalKg: number;
  diffTotalKg: number;
  totalPercentage: number;
  variancePercentage: number;
}

/**
 * Calculates row quantities for raw material entry.
 * Manual Qty is derived from: (manualTotal * percentage) / 100
 * Diff is derived from: Manual Qty - Machine Qty (Machine subtracted from Manual)
 */
export function calculateRawMaterialRow(
  manualTotal: number,
  machineKg: number,
  percentage: number
): { manualKg: number; machineKg: number; diffKg: number } {
  const manual = Number(((manualTotal * (percentage || 0)) / 100).toFixed(2));
  const machine = Number((Number(machineKg) || 0).toFixed(2));
  // User mandate: "the machine inoput have to be subscrated from the manual inoput"
  const diff = Number((manual - machine).toFixed(2));

  return {
    manualKg: manual,
    machineKg: machine,
    diffKg: diff,
  };
}

/**
 * Computes all column totals and net summary variance for the report.
 */
export function computeRawMaterialTotals(
  entries: RawMaterialEntryItem[],
  manualTotalInput: number
): LaminationRawMaterialTotals {
  const manualTotalKg = Number(manualTotalInput.toFixed(2));
  const machineTotalKg = Number(
    entries.reduce((acc, curr) => acc + (Number(curr.machineKg) || 0), 0).toFixed(2)
  );
  // Net difference: Manual Total - Machine Total
  const diffTotalKg = Number((manualTotalKg - machineTotalKg).toFixed(2));
  const totalPercentage = Number(
    entries.reduce((acc, curr) => acc + (Number(curr.percentage) || 0), 0).toFixed(2)
  );
  const variancePercentage = manualTotalKg > 0
    ? Number(((diffTotalKg / manualTotalKg) * 100).toFixed(2))
    : 0;

  return {
    manualTotalKg,
    machineTotalKg,
    diffTotalKg,
    totalPercentage,
    variancePercentage,
  };
}

export const LAMINATION_PERCENTAGE_TOLERANCE = 0.01;

export interface RawMaterialPercentageValidation {
  valid: boolean;
  totalPercentage: number;
  remainingPercentage: number;
  error: string | null;
}

/**
 * Validates that raw material recipe percentages are non-negative, <= 100%,
 * and sum cleanly to 100% (within floating-point tolerance).
 */
export function validateRawMaterialPercentages(
  entries: ReadonlyArray<Pick<RawMaterialEntryItem, "percentage">>
): RawMaterialPercentageValidation {
  if (!entries || entries.length === 0) {
    return {
      valid: false,
      totalPercentage: 0,
      remainingPercentage: 100,
      error: "At least one raw material entry is required",
    };
  }

  let sum = 0;
  for (const entry of entries) {
    const p = Number(entry.percentage);
    if (!Number.isFinite(p) || p < 0 || p > 100) {
      return {
        valid: false,
        totalPercentage: Number(sum.toFixed(2)),
        remainingPercentage: Number((100 - sum).toFixed(2)),
        error: "Each raw material percentage must be between 0% and 100%",
      };
    }
    sum += p;
  }

  const totalPercentage = Number(sum.toFixed(2));
  const remainingPercentage = Number((100 - totalPercentage).toFixed(2));
  const isExact = Math.abs(totalPercentage - 100) <= LAMINATION_PERCENTAGE_TOLERANCE;

  if (!isExact) {
    return {
      valid: false,
      totalPercentage,
      remainingPercentage,
      error: `Total recipe percentage is ${totalPercentage.toFixed(1)}% (must equal 100%)`,
    };
  }

  return {
    valid: true,
    totalPercentage: 100,
    remainingPercentage: 0,
    error: null,
  };
}

/**
 * Updates a single raw material row's percentage and recalculates manual target,
 * optionally re-distributing machine quantity when Machine Total auto-distribution is active,
 * and recalculates variance (Manual - Machine).
 */
export function recalculateEntryWithPercentage(
  entry: RawMaterialEntryItem,
  nextPercentage: number,
  manualTotalKg: number,
  machineTotalKg: number,
  syncMachineFromTotal: boolean
): RawMaterialEntryItem {
  const safePct = Number.isFinite(nextPercentage)
    ? Math.min(100, Math.max(0, Number(nextPercentage.toFixed(2))))
    : 0;
  const targetMachineKg = syncMachineFromTotal
    ? Number(((machineTotalKg * safePct) / 100).toFixed(2))
    : entry.machineKg;

  const { manualKg, machineKg, diffKg } = calculateRawMaterialRow(
    manualTotalKg,
    targetMachineKg,
    safePct
  );

  return {
    ...entry,
    percentage: safePct,
    manualKg,
    machineKg,
    diffKg,
  };
}
