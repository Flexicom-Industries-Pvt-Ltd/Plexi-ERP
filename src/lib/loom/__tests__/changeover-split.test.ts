import { describe, it, expect } from "vitest";
import {
  applyEntryChangeWithChangeoverSplit,
  computeChangeoverSlotLocks,
  hasShiftSlotPassed,
} from "../changeover-split";
import { isTimeSlotLocked } from "../../tape-plant/telemetry-time-slots";
import { LoomReadingEntryItem } from "../loom-reading-types";

function makeEntry(overrides: Partial<LoomReadingEntryItem> = {}): LoomReadingEntryItem {
  return {
    loomNumber: 12,
    rowSequence: 1,
    operatorName: "Rajesh",
    size: "715",
    denier: "900",
    qualityType: "WOND/LPP/WHT/500/67/S1",
    initialReading: 1000,
    r1Reading: 1200,
    r1Prod: 200,
    r2Reading: 1450,
    r2Prod: 250,
    r3Reading: null,
    r3Prod: null,
    r4Reading: null,
    r4Prod: null,
    r5Reading: null,
    r5Prod: null,
    r6Reading: null,
    r6Prod: null,
    totalProduction: 450,
    breakdownReason: null,
    breakdownMinutes: 0,
    changeoverTargetQuality: null,
    efficiencyPct: 75,
    status: "RUNNING",
    remarks: "",
    ...overrides,
  };
}

const QUALITIES = [
  { code: "WOND/LPP/WHT/500/67/S1", size: "715", denier: 900 },
  { code: "AMB/PP/WHT/500/76/S1", size: "615", denier: 860 },
];

describe("Loom Single-Path Change Over Auto-Split & Slot Locking", () => {
  it("auto-creates child split row below when Breakdown Reason = 'Change Over' + Target Quality are set", () => {
    const initial = [makeEntry()];

    const step1 = applyEntryChangeWithChangeoverSplit(initial, {
      loomNumber: 12,
      rowSequence: 1,
      field: "breakdownReason",
      value: "Change Over",
      availableQualities: QUALITIES,
    });
    expect(step1.splitCreated).toBe(false);
    expect(step1.nextEntries[0].status).toBe("CHANGEOVER");

    const step2 = applyEntryChangeWithChangeoverSplit(step1.nextEntries, {
      loomNumber: 12,
      rowSequence: 1,
      field: "changeoverTargetQuality",
      value: "AMB/PP/WHT/500/76/S1",
      availableQualities: QUALITIES,
    });

    expect(step2.splitCreated).toBe(true);
    expect(step2.shouldFlushImmediately).toBe(true);
    expect(step2.nextEntries).toHaveLength(2);

    const [oldRow, newRow] = step2.nextEntries;
    expect(oldRow.rowSequence).toBe(1);
    expect(newRow.rowSequence).toBe(2);
    expect(newRow.qualityType).toBe("AMB/PP/WHT/500/76/S1");
    expect(newRow.size).toBe("615");
    expect(newRow.denier).toBe("860");
    // Last recorded reading (r2Reading = 1450) carries forward cleanly
    expect(newRow.initialReading).toBe(1450);
    expect(newRow.operatorName).toBe("Rajesh");
  });

  it("removes empty auto-created child split row if Breakdown Reason is reverted before production", () => {
    const step1 = applyEntryChangeWithChangeoverSplit([makeEntry()], {
      loomNumber: 12,
      rowSequence: 1,
      field: "breakdownReason",
      value: "Change Over",
      availableQualities: QUALITIES,
    });
    const step2 = applyEntryChangeWithChangeoverSplit(step1.nextEntries, {
      loomNumber: 12,
      rowSequence: 1,
      field: "changeoverTargetQuality",
      value: "AMB/PP/WHT/500/76/S1",
      availableQualities: QUALITIES,
    });
    expect(step2.nextEntries).toHaveLength(2);

    const reverted = applyEntryChangeWithChangeoverSplit(step2.nextEntries, {
      loomNumber: 12,
      rowSequence: 1,
      field: "breakdownReason",
      value: "Power Cut",
      availableQualities: QUALITIES,
    });

    expect(reverted.nextEntries).toHaveLength(1);
    expect(reverted.splitRemovedKeys).toEqual(["12_2"]);
    expect(reverted.nextEntries[0].status).toBe("RUNNING");
  });

  it("locks future slots on Old Quality row and locks passed/covered slots on New Quality row", () => {
    const parent = makeEntry({
      breakdownReason: "Change Over",
      changeoverTargetQuality: "AMB/PP/WHT/500/76/S1",
      initialReading: 1000,
      r1Reading: 1200,
      r2Reading: 1450,
    });
    const step = applyEntryChangeWithChangeoverSplit([parent], {
      loomNumber: 12,
      rowSequence: 1,
      field: "changeoverTargetQuality",
      value: "AMB/PP/WHT/500/76/S1",
      availableQualities: QUALITIES,
    });
    const [oldRow, newRow] = step.nextEntries;
    const rows = [oldRow, newRow];

    // Simulated current plant clock at 12:30 during Day Shift (08:00, 10:00, 12:00 passed; 14:00..20:00 upcoming)
    const now = new Date(2026, 10, 30, 12, 30, 0);
    const commonOpts = {
      slotDate: "2026-11-30",
      shiftName: "Day Shift",
      initialTimeSlot: "08:00",
      timeSlots: ["10:00", "12:00", "14:00", "16:00", "18:00", "20:00"],
      isBaseSlotLocked: () => false,
      now,
    };

    const oldLocks = computeChangeoverSlotLocks(oldRow, rows, commonOpts);
    expect(oldLocks.isOldClosedRow).toBe(true);
    // Old row: future slots r3..r6 (indices 3..6) blocked so zero new entries can be made
    expect(oldLocks.locked.slice(3)).toEqual([true, true, true, true]);

    const newLocks = computeChangeoverSlotLocks(newRow, rows, commonOpts);
    expect(newLocks.isNewSplitRow).toBe(true);
    // New row: Initial (idx 0) carried from parent + passed R1 (10:00), R2 (12:00) blocked; R3..R6 editable!
    expect(newLocks.locked).toEqual([true, true, true, false, false, false, false]);
  });

  it("handles overnight Night Shift slot clock transitions accurately", () => {
    const nightClock = new Date(2026, 10, 30, 22, 15, 0); // 10:15 PM on 2026-11-30
    expect(hasShiftSlotPassed("2026-11-30", "Night Shift", "22:00", 1, nightClock)).toBe(true);
    expect(hasShiftSlotPassed("2026-11-30", "Night Shift", "00:00", 2, nightClock)).toBe(false);
    expect(hasShiftSlotPassed("2026-11-30", "Night Shift", "02:00", 3, nightClock)).toBe(false);
  });

  it("keeps the current active 2-hour window editable on New split rows across all Day Shift intervals", () => {
    const daySlots = ["10:00", "12:00", "14:00", "16:00", "18:00", "20:00"];
    const slotChecks = [
      { hour: 10, min: 30, expectedOpenStartIdx: 1 }, // 10:00-12:00 active -> 10:00..20:00 open
      { hour: 12, min: 30, expectedOpenStartIdx: 2 }, // 12:00-14:00 active -> 12:00..20:00 open
      { hour: 15, min: 0, expectedOpenStartIdx: 3 },  // 14:00-16:00 active -> 14:00..20:00 open (15:00 case)
      { hour: 17, min: 0, expectedOpenStartIdx: 4 },  // 16:00-18:00 active -> 16:00..20:00 open
      { hour: 19, min: 0, expectedOpenStartIdx: 5 },  // 18:00-20:00 active -> 18:00..20:00 open
    ];

    for (const tc of slotChecks) {
      const now = new Date(2026, 11, 1, tc.hour, tc.min, 0);
      const blankOldRow = makeEntry({
        initialReading: null,
        r1Reading: null,
        r1Prod: null,
        r2Reading: null,
        r2Prod: null,
        totalProduction: 0,
        breakdownReason: "Change Over",
        changeoverTargetQuality: "AMB/PP/WHT/500/76/S1",
      });
      const step = applyEntryChangeWithChangeoverSplit([blankOldRow], {
        loomNumber: 12,
        rowSequence: 1,
        field: "changeoverTargetQuality",
        value: "AMB/PP/WHT/500/76/S1",
        availableQualities: QUALITIES,
      });
      const [oldRow, newRow] = step.nextEntries;

      const locks = computeChangeoverSlotLocks(newRow, [oldRow, newRow], {
        slotDate: "2026-12-01",
        shiftName: "DAY",
        initialTimeSlot: "08:00",
        timeSlots: daySlots,
        isBaseSlotLocked: (slotTime) => isTimeSlotLocked("2026-12-01", slotTime, 120, "DAY", now),
        now,
      });

      for (let i = 1; i <= 6; i++) {
        expect(locks.locked[i]).toBe(i < tc.expectedOpenStartIdx);
      }
    }
  });

  it("still blocks pre-changeover slots covered on Old row while keeping current window open if not recorded on Old", () => {
    // At 15:00 (14:00-16:00 active window): Old row recorded up to 12:00 (r2Reading), NOT 14:00
    const now = new Date(2026, 11, 1, 15, 0, 0);
    const parent = makeEntry({
      breakdownReason: "Change Over",
      changeoverTargetQuality: "AMB/PP/WHT/500/76/S1",
      initialReading: 1000,
      r1Reading: 1200,
      r2Reading: 1450,
    });
    const step = applyEntryChangeWithChangeoverSplit([parent], {
      loomNumber: 12,
      rowSequence: 1,
      field: "changeoverTargetQuality",
      value: "AMB/PP/WHT/500/76/S1",
      availableQualities: QUALITIES,
    });
    const [oldRow, newRow] = step.nextEntries;
    const locks = computeChangeoverSlotLocks(newRow, [oldRow, newRow], {
      slotDate: "2026-12-01",
      shiftName: "DAY",
      initialTimeSlot: "08:00",
      timeSlots: ["10:00", "12:00", "14:00", "16:00", "18:00", "20:00"],
      isBaseSlotLocked: (slotTime) => isTimeSlotLocked("2026-12-01", slotTime, 120, "DAY", now),
      now,
    });

    // I/R (carried), 10:00, 12:00 locked; 14:00..20:00 open!
    expect(locks.locked).toEqual([true, true, true, false, false, false, false]);
  });

  it("keeps active overnight Night Shift window editable on New split rows", () => {
    // Shift date 2026-12-01 Night Shift at 01:00 AM on 2026-12-02 (00:00-02:00 active window)
    const now = new Date(2026, 11, 2, 1, 0, 0);
    const nightSlots = ["22:00", "00:00", "02:00", "04:00", "06:00", "08:00"];
    const parent = makeEntry({
      breakdownReason: "Change Over",
      changeoverTargetQuality: "AMB/PP/WHT/500/76/S1",
      initialReading: 1000,
      r1Reading: 1180,
      r2Reading: null,
      r2Prod: null,
      totalProduction: 180,
    });
    const step = applyEntryChangeWithChangeoverSplit([parent], {
      loomNumber: 12,
      rowSequence: 1,
      field: "changeoverTargetQuality",
      value: "AMB/PP/WHT/500/76/S1",
      availableQualities: QUALITIES,
    });
    const [oldRow, newRow] = step.nextEntries;
    const locks = computeChangeoverSlotLocks(newRow, [oldRow, newRow], {
      slotDate: "2026-12-01",
      shiftName: "NIGHT",
      initialTimeSlot: "20:00",
      timeSlots: nightSlots,
      isBaseSlotLocked: (slotTime) => isTimeSlotLocked("2026-12-01", slotTime, 120, "NIGHT", now),
      now,
    });

    // 20:00 (I/R carried/expired), 22:00 (covered & expired) locked; 00:00 (active!) .. 08:00 open!
    expect(locks.locked).toEqual([true, true, false, false, false, false, false]);
  });
});
