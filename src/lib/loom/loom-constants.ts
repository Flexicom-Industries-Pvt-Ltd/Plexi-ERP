/**
 * Shared client & server circular loom fleet constants and pure range utilities.
 * Keeps client bundles free of Prisma / database imports.
 */

export const DEFAULT_TOTAL_FACTORY_LOOMS = 94;
export const MIN_FACTORY_LOOMS = 1;
export const MAX_FACTORY_LOOMS = 500;
export const TOTAL_FACTORY_LOOMS_CONFIG_KEY = "TOTAL_FACTORY_LOOMS";

export interface LoomRangeBucket {
  start: number;
  end: number;
  label: string;
}

export interface LoomFleetMachineItem {
  loomNumber: number;
  isAllocated: boolean;
  qualityCode: string | null;
  colorGroup: string | null;
}

export interface LoomFleetStatus {
  totalLooms: number;
  allocatedCount: number;
  idleCount: number;
  minSafeFloor: number;
  maxAllowedLooms: number;
  looms: LoomFleetMachineItem[];
}

/**
 * Generates inclusive 10-machine quick-select buckets covering 1..totalLooms
 * (e.g., for 94: [1..10], [11..20], ..., [81..90], [91..94]).
 */
export function buildLoomRanges(totalLooms: number, step = 10): LoomRangeBucket[] {
  const safeTotal = Math.max(
    MIN_FACTORY_LOOMS,
    Math.min(MAX_FACTORY_LOOMS, Math.floor(totalLooms) || DEFAULT_TOTAL_FACTORY_LOOMS)
  );
  const safeStep = Math.max(1, Math.floor(step) || 10);
  const ranges: LoomRangeBucket[] = [];

  for (let start = 1; start <= safeTotal; start += safeStep) {
    const end = Math.min(safeTotal, start + safeStep - 1);
    ranges.push({
      start,
      end,
      label: `+${start}..${end}`,
    });
  }

  return ranges;
}
