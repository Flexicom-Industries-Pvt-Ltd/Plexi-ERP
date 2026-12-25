import { db } from "@/lib/db";

export interface ConsumedRollRef {
  id?: string | null;
  loomRollCuttingEntryId?: string | null;
  rollNumber?: string | null;
}

export interface ConsumedLoomRollFilter {
  consumedEntryIds: Set<string>;
  consumedRollNumbers: Set<string>;
}

export function normalizeRollNumberKey(rollNumber?: string | null): string {
  return (rollNumber || "").trim().toUpperCase();
}

export function buildConsumedLoomRollFilter(
  entries: ReadonlyArray<{ loomRollCuttingEntryId?: string | null; rollNumber?: string | null }>
): ConsumedLoomRollFilter {
  const consumedEntryIds = new Set<string>();
  const consumedRollNumbers = new Set<string>();

  for (const entry of entries) {
    const cuttingId = (entry.loomRollCuttingEntryId || "").trim();
    if (cuttingId) {
      consumedEntryIds.add(cuttingId);
    }
    const normRoll = normalizeRollNumberKey(entry.rollNumber);
    if (normRoll) {
      consumedRollNumbers.add(normRoll);
    }
  }

  return { consumedEntryIds, consumedRollNumbers };
}

export function isLoomRollConsumed(
  roll: { id?: string | null; rollNumber?: string | null },
  filter: ConsumedLoomRollFilter
): boolean {
  const id = (roll.id || "").trim();
  if (id && filter.consumedEntryIds.has(id)) {
    return true;
  }
  const normRoll = normalizeRollNumberKey(roll.rollNumber);
  if (normRoll && filter.consumedRollNumbers.has(normRoll)) {
    return true;
  }
  return false;
}

/**
 * Fetches all Loom rolls that have been picked/laminated in Lamination Production Reports.
 * Any matching LoomRollCuttingEntry is excluded from Loom Roll Stock & Lamination available dropdowns.
 */
export async function getLoomRollsConsumedByLamination(): Promise<ConsumedLoomRollFilter> {
  const laminatedEntries = await db.laminationProductionEntry.findMany({
    where: {
      OR: [
        { loomRollCuttingEntryId: { not: null } },
        { rollNumber: { not: "" } },
      ],
    },
    select: {
      loomRollCuttingEntryId: true,
      rollNumber: true,
    },
  });

  return buildConsumedLoomRollFilter(laminatedEntries);
}
