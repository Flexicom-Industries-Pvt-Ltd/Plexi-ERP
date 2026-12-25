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
  if (!db?.laminationProductionEntry?.findMany) {
    return { consumedEntryIds: new Set(), consumedRollNumbers: new Set() };
  }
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

export function buildConsumedPrintingRollSet(
  entries: ReadonlyArray<{ rollNumber?: string | null }>
): Set<string> {
  const consumed = new Set<string>();
  for (const entry of entries) {
    const norm = normalizeRollNumberKey(entry.rollNumber);
    if (norm) consumed.add(norm);
  }
  return consumed;
}

export function isRollConsumedByPrinting(
  rollNumber: string | null | undefined,
  consumedSet: ReadonlySet<string>
): boolean {
  const norm = normalizeRollNumberKey(rollNumber);
  return norm.length > 0 && consumedSet.has(norm);
}

/**
 * Fetches all roll numbers already used/printed in Printing Daily Production Reports.
 * Matching rolls are deducted from Lam Roll Stock, Loom Roll Stock, Lamination & Printing dropdowns.
 */
export async function getRollsConsumedByPrinting(): Promise<Set<string>> {
  if (!db?.printingDailyReportEntry?.findMany) {
    return new Set<string>();
  }
  const printedEntries = await db.printingDailyReportEntry.findMany({
    where: { rollNumber: { not: "" } },
    select: { rollNumber: true },
  });
  return buildConsumedPrintingRollSet(printedEntries);
}

const PG_INT4_MAX = 2_147_483_647;

/**
 * Parses an explicit loomNumber query param safely within PostgreSQL INT4 bounds.
 */
export function parseSafeLoomNumberFilter(raw?: string | null): number | null {
  const trimmed = (raw || "").trim();
  if (!/^\d{1,9}$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return Number.isInteger(n) && n > 0 && n <= PG_INT4_MAX ? n : null;
}

/**
 * Extracts a loom number from free-text search only when the query itself is a
 * short loom number (e.g. "88", "#88", "loom 88"), preventing roll numbers such as
 * "ROL-202612-00110" ("20261200110") from overflowing PostgreSQL INT4 filters.
 */
export function parseLoomNumberFromSearch(raw?: string | null): number | null {
  const trimmed = (raw || "").trim();
  const match = trimmed.match(/^(?:loom\s*#?\s*|#)?(\d{1,4})$/i);
  if (!match) return null;
  const n = Number(match[1]);
  return Number.isInteger(n) && n > 0 && n <= PG_INT4_MAX ? n : null;
}
