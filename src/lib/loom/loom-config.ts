import { db } from "@/lib/db";
import {
  DEFAULT_TOTAL_FACTORY_LOOMS,
  MAX_FACTORY_LOOMS,
  MIN_FACTORY_LOOMS,
  TOTAL_FACTORY_LOOMS_CONFIG_KEY,
  type LoomFleetMachineItem,
  type LoomFleetStatus,
} from "./loom-constants";

export type { LoomFleetMachineItem, LoomFleetStatus };

const CACHE_TTL_MS = 10_000;

let cachedTotalLooms: number | null = null;
let cachedAt = 0;

export interface LoomDeductionConflict {
  loomNumber: number;
  qualityCode: string;
}

export class LoomDeductionConflictError extends Error {
  readonly conflicts: LoomDeductionConflict[];

  constructor(conflicts: LoomDeductionConflict[], targetTotal: number) {
    const preview = conflicts
      .slice(0, 6)
      .map((c) => `#${c.loomNumber} (${c.qualityCode})`)
      .join(", ");
    const suffix = conflicts.length > 6 ? ` and ${conflicts.length - 6} more` : "";
    super(
      `Cannot reduce looms to ${targetTotal}: Loom(s) ${preview}${suffix} are currently allocated. Unassign them in Loom Summary before deducting.`
    );
    this.name = "LoomDeductionConflictError";
    this.conflicts = conflicts;
  }
}

export function invalidateTotalFactoryLoomsCache(): void {
  cachedTotalLooms = null;
  cachedAt = 0;
}

function clampLoomCount(raw: number): number {
  return Math.max(MIN_FACTORY_LOOMS, Math.min(MAX_FACTORY_LOOMS, Math.floor(raw)));
}

/**
 * Resolves the authoritative circular loom fleet count from ConfigParameter.
 * Falls back to DEFAULT_TOTAL_FACTORY_LOOMS (94) cleanly if unset or unavailable.
 */
export async function getTotalFactoryLooms(): Promise<number> {
  const now = Date.now();
  if (cachedTotalLooms !== null && now - cachedAt < CACHE_TTL_MS) {
    return cachedTotalLooms;
  }

  try {
    const config = await db.configParameter.findUnique({
      where: { key: TOTAL_FACTORY_LOOMS_CONFIG_KEY },
      select: { value: true },
    });

    const parsed = config ? parseInt(config.value, 10) : NaN;
    const resolved = Number.isFinite(parsed) && parsed >= MIN_FACTORY_LOOMS
      ? clampLoomCount(parsed)
      : DEFAULT_TOTAL_FACTORY_LOOMS;

    cachedTotalLooms = resolved;
    cachedAt = now;
    return resolved;
  } catch {
    return DEFAULT_TOTAL_FACTORY_LOOMS;
  }
}

/**
 * Builds the full circular loom fleet matrix (1..N) with live quality allocations
 * and the lowest safe deduction floor.
 */
export async function getLoomFleetStatus(): Promise<LoomFleetStatus> {
  const [totalLooms, activeMappings] = await Promise.all([
    getTotalFactoryLooms(),
    db.loomMachineMapping.findMany({
      where: { isActive: true },
      select: {
        qualityCode: true,
        colorGroup: true,
        loomNumbers: true,
      },
      orderBy: { qualityCode: "asc" },
    }),
  ]);

  const ownerMap = new Map<number, { qualityCode: string; colorGroup: string | null }>();
  let maxAllocatedLoom = 0;

  for (const mapping of activeMappings) {
    for (const rawNum of mapping.loomNumbers || []) {
      const num = Number(rawNum);
      if (!Number.isFinite(num) || num < 1) continue;
      if (num > maxAllocatedLoom) maxAllocatedLoom = num;
      if (!ownerMap.has(num)) {
        ownerMap.set(num, {
          qualityCode: mapping.qualityCode,
          colorGroup: mapping.colorGroup || null,
        });
      }
    }
  }

  const looms: LoomFleetMachineItem[] = [];
  let allocatedCount = 0;

  for (let i = 1; i <= totalLooms; i++) {
    const owner = ownerMap.get(i);
    if (owner) allocatedCount++;
    looms.push({
      loomNumber: i,
      isAllocated: Boolean(owner),
      qualityCode: owner?.qualityCode || null,
      colorGroup: owner?.colorGroup || null,
    });
  }

  return {
    totalLooms,
    allocatedCount,
    idleCount: Math.max(0, totalLooms - allocatedCount),
    minSafeFloor: Math.max(MIN_FACTORY_LOOMS, maxAllocatedLoom),
    maxAllowedLooms: MAX_FACTORY_LOOMS,
    looms,
  };
}

/**
 * Updates total factory looms count with deduction conflict protection.
 */
export async function setTotalFactoryLooms(
  nextTotalRaw: number,
  updatedBy?: string
): Promise<{ previousTotal: number; totalLooms: number; delta: number }> {
  const nextTotal = clampLoomCount(nextTotalRaw);
  const previousTotal = await getTotalFactoryLooms();

  if (nextTotal < previousTotal) {
    const activeMappings = await db.loomMachineMapping.findMany({
      where: { isActive: true },
      select: { qualityCode: true, loomNumbers: true },
    });

    const conflicts: LoomDeductionConflict[] = [];
    for (const m of activeMappings) {
      for (const rawNum of m.loomNumbers || []) {
        const num = Number(rawNum);
        if (Number.isFinite(num) && num > nextTotal) {
          conflicts.push({ loomNumber: num, qualityCode: m.qualityCode });
        }
      }
    }

    if (conflicts.length > 0) {
      conflicts.sort((a, b) => a.loomNumber - b.loomNumber);
      throw new LoomDeductionConflictError(conflicts, nextTotal);
    }
  }

  const existing = await db.configParameter.findUnique({
    where: { key: TOTAL_FACTORY_LOOMS_CONFIG_KEY },
  });

  const description = "Total active circular looms in the factory shed (1..N)";
  if (existing) {
    await db.configParameter.update({
      where: { key: TOTAL_FACTORY_LOOMS_CONFIG_KEY },
      data: {
        value: String(nextTotal),
        description,
        isSystem: true,
        updatedBy: updatedBy || null,
      },
    });
  } else {
    await db.configParameter.create({
      data: {
        key: TOTAL_FACTORY_LOOMS_CONFIG_KEY,
        value: String(nextTotal),
        description,
        isSystem: true,
        updatedBy: updatedBy || null,
      },
    });
  }

  cachedTotalLooms = nextTotal;
  cachedAt = Date.now();

  return {
    previousTotal,
    totalLooms: nextTotal,
    delta: nextTotal - previousTotal,
  };
}
