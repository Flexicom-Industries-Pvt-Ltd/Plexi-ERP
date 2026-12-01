import {
  LoomReadingEntryItem,
  computeIntervalDeltas,
  computeLoomEfficiency,
} from "./loom-reading-types";

export const READING_SLOT_FIELDS = [
  "initialReading",
  "r1Reading",
  "r2Reading",
  "r3Reading",
  "r4Reading",
  "r5Reading",
  "r6Reading",
] as const;

export type ReadingSlotField = (typeof READING_SLOT_FIELDS)[number];

export interface QualityLookupOption {
  code: string;
  size?: string | null;
  denier?: number | null;
  reedSpaceCm?: number | null;
}

export interface LoomRowSlotLockResult {
  locked: boolean[];
  reasons: (string | null)[];
  isOldClosedRow: boolean;
  isNewSplitRow: boolean;
  cutoffIndex: number;
}

function isValidNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

/** Returns the most recent numeric meter reading recorded on a row (r6 down to initial). */
export function getLatestSlotValue(entry: Partial<LoomReadingEntryItem>): number | null {
  for (let i = READING_SLOT_FIELDS.length - 1; i >= 0; i--) {
    const val = entry[READING_SLOT_FIELDS[i]];
    if (isValidNumber(val)) return val;
  }
  return null;
}

/** Returns the highest slot index (0..6) with a recorded numeric reading, or -1 if none. */
export function getLastRecordedSlotIndex(entry: Partial<LoomReadingEntryItem>): number {
  for (let i = READING_SLOT_FIELDS.length - 1; i >= 0; i--) {
    const val = entry[READING_SLOT_FIELDS[i]];
    if (isValidNumber(val)) return i;
  }
  return -1;
}

/** Checks if a scheduled shift slot time has already arrived/passed for a shift date. */
export function hasShiftSlotPassed(
  slotDate: string,
  shiftName: string,
  slotTime: string,
  slotIdx: number,
  now: Date = new Date()
): boolean {
  if (!slotDate || !slotTime) return false;
  // Format local calendar YYYY-MM-DD to match factory plant clock
  const localToday = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
    now.getDate()
  ).padStart(2, "0")}`;

  if (slotDate < localToday) return true;
  if (slotDate > localToday) return false;

  const [hh, mm] = slotTime.split(":").map(Number);
  if (!Number.isFinite(hh)) return false;

  const isNight =
    shiftName.toUpperCase().includes("NIGHT") || shiftName.toUpperCase().includes("SHIFT B");

  // Compute shift-aware hour offset relative to shift start date
  const [y, m, d] = slotDate.split("-").map(Number);
  const slotTs = new Date(y, (m || 1) - 1, d || 1, hh, mm || 0, 0, 0);
  if (isNight && slotIdx > 0 && hh < 12) {
    // Overnight slots (00:00..08:00) belong to next calendar morning
    slotTs.setDate(slotTs.getDate() + 1);
  } else if (!isNight && slotIdx > 0 && hh < 8) {
    // Standard 12h Day slots formatted in 12h (e.g. "02:00", "04:00", "06:00") -> 14:00, 16:00, 18:00
    slotTs.setHours(hh + 12);
  } else if (!isNight && slotIdx === 6 && hh === 8) {
    slotTs.setHours(20);
  }

  return now.getTime() >= slotTs.getTime();
}

export function getHighestPassedSlotIndex(
  slotDate: string,
  shiftName: string,
  initialTimeSlot: string,
  timeSlots: string[],
  now: Date = new Date()
): number {
  const allTimes = [
    initialTimeSlot || "08:00",
    timeSlots[0] || "10:00",
    timeSlots[1] || "12:00",
    timeSlots[2] || "14:00",
    timeSlots[3] || "16:00",
    timeSlots[4] || "18:00",
    timeSlots[5] || "20:00",
  ];
  let highest = -1;
  for (let i = 0; i < allTimes.length; i++) {
    if (hasShiftSlotPassed(slotDate, shiftName, allTimes[i], i, now)) {
      highest = i;
    }
  }
  return highest;
}

/**
 * Computes per-slot lock flags (`initialReading`, `r1Reading`..`r6Reading`) for a row
 * enforcing strict Change Over split locking:
 * - Old changed-over row: locked forward after last recorded slot (zero new entries allowed).
 * - New split row: passed / pre-changeover intervals blocked, remaining upcoming blanks editable.
 */
export function computeChangeoverSlotLocks(
  entry: LoomReadingEntryItem,
  allRowsForLoom: LoomReadingEntryItem[],
  opts: {
    slotDate: string;
    shiftName: string;
    initialTimeSlot: string;
    timeSlots: string[];
    isBaseSlotLocked: (slotTime: string) => boolean;
    now?: Date;
  }
): LoomRowSlotLockResult {
  const sorted = [...allRowsForLoom].sort(
    (a, b) => (a.rowSequence || 1) - (b.rowSequence || 1)
  );
  const mySeq = entry.rowSequence || 1;
  const myIdx = sorted.findIndex((r) => (r.rowSequence || 1) === mySeq);
  const prevRow = myIdx > 0 ? sorted[myIdx - 1] : null;
  const nextRow = myIdx >= 0 && myIdx < sorted.length - 1 ? sorted[myIdx + 1] : null;

  const isOldClosedRow =
    Boolean(nextRow) ||
    (entry.breakdownReason === "Change Over" && Boolean(entry.changeoverTargetQuality?.trim()));
  const isNewSplitRow = Boolean(prevRow);

  const slotTimes = [
    opts.initialTimeSlot || "08:00",
    opts.timeSlots[0] || "10:00",
    opts.timeSlots[1] || "12:00",
    opts.timeSlots[2] || "14:00",
    opts.timeSlots[3] || "16:00",
    opts.timeSlots[4] || "18:00",
    opts.timeSlots[5] || "20:00",
  ];

  const locked: boolean[] = Array(7).fill(false);
  const reasons: (string | null)[] = Array(7).fill(null);

  let cutoffIndex = -1;

  if (isNewSplitRow && prevRow) {
    const prevLast = getLastRecordedSlotIndex(prevRow);
    // Lock only slots already recorded on the old quality row; elapsed 2h windows
    // are enforced uniformly below via opts.isBaseSlotLocked (preserving the current
    // active 2-hour interval across all slots & shifts, e.g. 14:00 at 15:00).
    cutoffIndex = prevLast;

    // Block initialReading if auto-carried from a recorded previous reading
    if (prevLast >= 0 && isValidNumber(entry.initialReading)) {
      locked[0] = true;
      reasons[0] = "Carried forward from pre-changeover reading";
    }

    for (let i = 1; i <= 6; i++) {
      if (i <= cutoffIndex) {
        locked[i] = true;
        reasons[i] = "Already recorded on pre-changeover quality row";
      }
    }
  }

  if (isOldClosedRow) {
    const ownLast = Math.max(0, getLastRecordedSlotIndex(entry));
    cutoffIndex = isNewSplitRow ? cutoffIndex : ownLast;
    const targetName =
      nextRow?.qualityType || entry.changeoverTargetQuality || "new quality";

    for (let i = 1; i <= 6; i++) {
      const val = entry[READING_SLOT_FIELDS[i]];
      if (i > ownLast || !isValidNumber(val)) {
        locked[i] = true;
        reasons[i] = `Locked — loom changed over to ${targetName}`;
      }
    }
  }

  // Merge base 2-hour window time-slot lock cleanly
  for (let i = 0; i < 7; i++) {
    if (!locked[i] && opts.isBaseSlotLocked(slotTimes[i])) {
      locked[i] = true;
      reasons[i] = `Auto-locked (>2h window past ${slotTimes[i]})`;
    }
  }

  return {
    locked,
    reasons,
    isOldClosedRow,
    isNewSplitRow,
    cutoffIndex,
  };
}

function lookupQualitySpecs(
  qualityCode: string,
  availableQualities: QualityLookupOption[]
): { size?: string; denier?: string } {
  const clean = qualityCode.trim().toLowerCase();
  if (!clean) return {};
  const found = availableQualities.find((q) => q.code.trim().toLowerCase() === clean);
  if (!found) return {};
  const size = found.size
    ? found.size
    : found.reedSpaceCm
    ? String(found.reedSpaceCm * 10)
    : undefined;
  const denier = found.denier ? String(found.denier) : undefined;
  return { size, denier };
}

function hasAnyIntervalProductionOrReading(entry: Partial<LoomReadingEntryItem>): boolean {
  for (let i = 1; i < READING_SLOT_FIELDS.length; i++) {
    if (isValidNumber(entry[READING_SLOT_FIELDS[i]])) return true;
  }
  return (entry.totalProduction || 0) > 0;
}

/**
 * Applies a field edit to `entries` and enforces Single-Path Change Over splitting:
 * - Selecting Breakdown Reason = "Change Over" + Target Quality auto-creates the child row below.
 * - Reverting Breakdown Reason away from "Change Over" cleans up any untouched child row.
 */
export function applyEntryChangeWithChangeoverSplit(
  entries: LoomReadingEntryItem[],
  params: {
    loomNumber: number;
    rowSequence: number;
    field: keyof LoomReadingEntryItem;
    value: any;
    availableQualities: QualityLookupOption[];
    shiftHours?: number;
  }
): {
  nextEntries: LoomReadingEntryItem[];
  splitCreated: boolean;
  splitRemovedKeys: string[];
  shouldFlushImmediately: boolean;
} {
  const { loomNumber, rowSequence, field, value, availableQualities, shiftHours = 12 } = params;
  const seq = rowSequence || 1;
  let splitCreated = false;
  const splitRemovedKeys: string[] = [];
  let shouldFlushImmediately =
    field === "breakdownReason" ||
    field === "changeoverTargetQuality" ||
    field === "qualityType" ||
    field === "status";

  let updatedParent: LoomReadingEntryItem | null = null;
  let revertedFromChangeover = false;

  const updatedList = entries.map((item) => {
    if (item.loomNumber !== loomNumber || (item.rowSequence || 1) !== seq) {
      return item;
    }

    const updated: LoomReadingEntryItem = {
      ...item,
      [field]: value,
    };

    if (READING_SLOT_FIELDS.includes(field as ReadingSlotField)) {
      const deltas = computeIntervalDeltas(updated);
      Object.assign(updated, deltas);
      if (deltas.totalProduction > 0 && updated.status === "IDLE") {
        updated.status = "RUNNING";
      }
    }

    if (field === "breakdownReason") {
      if (value === "Change Over") {
        if (updated.status === "RUNNING") {
          updated.status = "CHANGEOVER";
        }
      } else if (item.breakdownReason === "Change Over") {
        updated.changeoverTargetQuality = null;
        if (updated.status === "CHANGEOVER") {
          updated.status = "RUNNING";
        }
        revertedFromChangeover = true;
      }
    }

    if (field === "qualityType") {
      const specs = lookupQualitySpecs(String(value || ""), availableQualities);
      if (specs.size) updated.size = specs.size;
      if (specs.denier) updated.denier = specs.denier;
    }

    const eff = computeLoomEfficiency(
      updated.totalProduction || 0,
      updated.qualityType,
      Number(updated.breakdownMinutes) || 0,
      shiftHours
    );
    updated.efficiencyPct = eff.efficiencyPct;
    updatedParent = updated;
    return updated;
  });

  if (!updatedParent) {
    return { nextEntries: updatedList, splitCreated, splitRemovedKeys, shouldFlushImmediately };
  }

  const parentRow: LoomReadingEntryItem = updatedParent;
  let finalList = updatedList;

  // Cleanup untouched child row if operator switched Breakdown Reason away from "Change Over"
  if (revertedFromChangeover) {
    finalList = updatedList.filter((item) => {
      if (
        item.loomNumber === loomNumber &&
        (item.rowSequence || 1) > seq &&
        !hasAnyIntervalProductionOrReading(item)
      ) {
        splitRemovedKeys.push(`${item.loomNumber}_${item.rowSequence || 1}`);
        return false;
      }
      return true;
    });
    return { nextEntries: finalList, splitCreated, splitRemovedKeys, shouldFlushImmediately };
  }

  // Enforce automatic split row creation/sync when Change Over + Target Quality are set
  const targetQuality = (parentRow.changeoverTargetQuality || "").trim();
  const isChangeoverActive =
    parentRow.breakdownReason === "Change Over" && Boolean(targetQuality);

  if (isChangeoverActive) {
    const childRowIndex = finalList.findIndex(
      (item) => item.loomNumber === loomNumber && (item.rowSequence || 1) > seq
    );
    const specs = lookupQualitySpecs(targetQuality, availableQualities);
    const parentEndMeter = getLatestSlotValue(parentRow);

    if (childRowIndex >= 0) {
      const existingChild = finalList[childRowIndex];
      const nextChild: LoomReadingEntryItem = {
        ...existingChild,
        qualityType: targetQuality,
        size: specs.size ?? existingChild.size,
        denier: specs.denier ?? existingChild.denier,
        initialReading:
          !hasAnyIntervalProductionOrReading(existingChild) && parentEndMeter !== null
            ? parentEndMeter
            : existingChild.initialReading,
        remarks: `Changeover to ${targetQuality}`,
      };
      nextChild.efficiencyPct = computeLoomEfficiency(
        nextChild.totalProduction || 0,
        nextChild.qualityType,
        Number(nextChild.breakdownMinutes) || 0,
        shiftHours
      ).efficiencyPct;

      finalList = finalList.map((r, idx) => (idx === childRowIndex ? nextChild : r));
    } else {
      const loomRows = finalList.filter((item) => item.loomNumber === loomNumber);
      const maxSeq = Math.max(...loomRows.map((r) => r.rowSequence || 1), 1);

      const newChildRow: LoomReadingEntryItem = {
        loomNumber,
        rowSequence: maxSeq + 1,
        operatorName: parentRow.operatorName,
        size: specs.size ?? parentRow.size,
        denier: specs.denier ?? parentRow.denier,
        qualityType: targetQuality,
        initialReading: parentEndMeter,
        r1Reading: null,
        r1Prod: null,
        r2Reading: null,
        r2Prod: null,
        r3Reading: null,
        r3Prod: null,
        r4Reading: null,
        r4Prod: null,
        r5Reading: null,
        r5Prod: null,
        r6Reading: null,
        r6Prod: null,
        totalProduction: 0,
        breakdownReason: null,
        breakdownMinutes: 0,
        changeoverTargetQuality: null,
        efficiencyPct: 0,
        status: "RUNNING",
        remarks: `Changeover to ${targetQuality}`,
      };

      const insertAfterIdx = finalList.findLastIndex((item) => item.loomNumber === loomNumber);
      const spliced = [...finalList];
      spliced.splice(insertAfterIdx + 1, 0, newChildRow);
      finalList = spliced;
      splitCreated = true;
      shouldFlushImmediately = true;
    }
  }

  return { nextEntries: finalList, splitCreated, splitRemovedKeys, shouldFlushImmediately };
}
