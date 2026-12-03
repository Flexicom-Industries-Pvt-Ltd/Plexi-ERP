import {
  LoomRollCuttingEntryItem,
  generateNextRollNumber,
} from "./loom-roll-cutting-types";

export const DEFAULT_ROLL_CUTTING_STARTER_ROWS = 5;

/**
 * Creates a clean blank starter row for immediate inline spreadsheet entry
 * without prematurely consuming a permanent roll number until the user edits it.
 */
export function createBlankRollCuttingRow(sequence: number): LoomRollCuttingEntryItem {
  return {
    sequence,
    rollNumber: "",
    loomNumber: 0,
    size: "",
    qualityType: "",
    contractor: "",
    initialReading: "",
    finalReading: "",
    meter: 0,
    grossWeightKg: "",
    tareWeightKg: 1.2,
    nettWeightKg: 0,
    avgWeightPerMeter: 0,
    supervisorSign: "",
    remarks: "",
    photoUrl: null,
  };
}

function hasPositiveOrExplicitNumericInput(val: number | string | null | undefined): boolean {
  if (val === "" || val === null || val === undefined) return false;
  const num = Number(val);
  return !isNaN(num) && num > 0;
}

/**
 * Returns true if a Roll Cutting row contains persisted DB data or operator-entered data.
 * Untouched starter blank rows return false so they are never auto-saved, counted in KPIs,
 * or issued real server roll numbers prematurely.
 */
export function isRollCuttingRowPopulated(entry: LoomRollCuttingEntryItem | null | undefined): boolean {
  if (!entry) return false;
  if (entry.id) return true;
  if (Boolean(entry.rollNumber?.trim())) return true;
  if (Number(entry.loomNumber) > 0) return true;
  if (Boolean(entry.size?.trim())) return true;
  if (Boolean(entry.qualityType?.trim())) return true;
  if (Boolean(entry.contractor?.trim())) return true;
  if (hasPositiveOrExplicitNumericInput(entry.initialReading)) return true;
  if (hasPositiveOrExplicitNumericInput(entry.finalReading)) return true;
  if (hasPositiveOrExplicitNumericInput(entry.grossWeightKg)) return true;
  if (
    entry.tareWeightKg !== "" &&
    entry.tareWeightKg !== null &&
    entry.tareWeightKg !== undefined &&
    !isNaN(Number(entry.tareWeightKg)) &&
    Number(entry.tareWeightKg) !== 1.2
  ) {
    return true;
  }
  if (Boolean(entry.supervisorSign?.trim())) return true;
  if (Boolean(entry.remarks?.trim())) return true;
  if (Boolean(entry.photoUrl)) return true;
  return false;
}

/**
 * Pads UI entries with untouched blank starter rows up to `minRows` so the table
 * is immediately visible and ready for entry on load without clicking "+ Add".
 */
export function ensureStarterRollCuttingRows(
  entries: LoomRollCuttingEntryItem[],
  minRows: number = DEFAULT_ROLL_CUTTING_STARTER_ROWS
): LoomRollCuttingEntryItem[] {
  const normalized = entries.map((e, idx) => ({
    ...e,
    sequence: idx + 1,
  }));

  while (normalized.length < minRows) {
    normalized.push(createBlankRollCuttingRow(normalized.length + 1));
  }

  return normalized;
}

/**
 * Assigns a roll number to a newly populated starter row if it doesn't have one yet,
 * returning both the roll number used and the next unused candidate for subsequent rows.
 */
export function resolveNextSuggestedRollNumber(
  existingEntries: LoomRollCuttingEntryItem[],
  suggestedRollNumber: string,
  targetDate: string
): { assignedRollNumber: string; nextSuggestedRollNumber: string } {
  const usedRollNumbers = new Set(
    existingEntries.map((e) => (e.rollNumber || "").trim()).filter(Boolean)
  );

  let candidate = suggestedRollNumber || generateNextRollNumber(undefined, targetDate);
  let guard = 0;
  while (usedRollNumbers.has(candidate) && guard < 200) {
    candidate = generateNextRollNumber(candidate, targetDate);
    guard += 1;
  }

  return {
    assignedRollNumber: candidate,
    nextSuggestedRollNumber: generateNextRollNumber(candidate, targetDate),
  };
}
