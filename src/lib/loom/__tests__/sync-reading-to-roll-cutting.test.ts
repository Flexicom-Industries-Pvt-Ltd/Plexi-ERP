import { describe, it, expect } from "vitest";
import {
  buildReadingSourceKey,
  isOldChangeoverEntry,
  selectReadingEntriesForRollSync,
  resolveReadingIntervalRange,
  SyncableReadingEntry,
} from "../sync-reading-to-roll-cutting";

const makeEntry = (overrides: Partial<SyncableReadingEntry> = {}): SyncableReadingEntry => ({
  loomNumber: 24,
  rowSequence: 1,
  operatorName: "Ravinder",
  size: "500",
  denier: "500",
  qualityType: "TOP/PP/WH/500/76/HC",
  initialReading: 1000,
  r1Reading: 1200,
  r2Reading: 1350,
  r3Reading: null,
  r4Reading: null,
  r5Reading: null,
  r6Reading: null,
  totalProduction: 350,
  breakdownReason: null,
  breakdownMinutes: 0,
  changeoverTargetQuality: null,
  status: "RUNNING",
  remarks: null,
  photoUrl: null,
  ...overrides,
});

describe("2 Hours Sheet -> Roll Cutting & Roll Stock Sync Helpers", () => {
  it("builds stable deterministic source keys per date, shift, loom, and rowSequence", () => {
    expect(buildReadingSourceKey("2026-12-01", "DAY", 24, 1)).toBe("RS-20261201-D-L24-S1");
    expect(buildReadingSourceKey("2026-12-01", "Shift A (Day)", 24, 1)).toBe("RS-20261201-D-L24-S1");
    expect(buildReadingSourceKey("2026-12-01", "NIGHT", 24, 2)).toBe("RS-20261201-N-L24-S2");
  });

  it("identifies only the completed old changeover row during DRAFT auto-save", () => {
    const oldChangeoverRow = makeEntry({
      loomNumber: 24,
      rowSequence: 1,
      status: "CHANGEOVER",
      breakdownReason: "Change Over",
      changeoverTargetQuality: "AMB/PP/Y/500/76/S1",
      totalProduction: 350,
    });
    const newSplitRow = makeEntry({
      loomNumber: 24,
      rowSequence: 2,
      qualityType: "AMB/PP/Y/500/76/S1",
      initialReading: 1350,
      r1Reading: null,
      r2Reading: null,
      r3Reading: 1500,
      totalProduction: 150,
      status: "RUNNING",
    });
    const normalLoomRow = makeEntry({
      loomNumber: 25,
      rowSequence: 1,
      totalProduction: 400,
      status: "RUNNING",
    });
    const zeroProdChangeover = makeEntry({
      loomNumber: 26,
      rowSequence: 1,
      status: "CHANGEOVER",
      breakdownReason: "Change Over",
      changeoverTargetQuality: "AMB/PP/Y/500/76/S1",
      totalProduction: 0,
    });

    expect(isOldChangeoverEntry(oldChangeoverRow)).toBe(true);
    expect(isOldChangeoverEntry(newSplitRow)).toBe(false);

    // While DRAFT: only the old changeover entry with >0 meters syncs immediately
    const draftSelected = selectReadingEntriesForRollSync(
      [oldChangeoverRow, newSplitRow, normalLoomRow, zeroProdChangeover],
      false
    );
    expect(draftSelected.map((e) => `${e.loomNumber}_${e.rowSequence}`)).toEqual(["24_1"]);

    // On SUBMIT: all produced entries (old changeover row, new split row, and normal running looms) sync
    const submitSelected = selectReadingEntriesForRollSync(
      [oldChangeoverRow, newSplitRow, normalLoomRow, zeroProdChangeover],
      true
    );
    expect(submitSelected.map((e) => `${e.loomNumber}_${e.rowSequence}`)).toEqual([
      "24_1",
      "24_2",
      "25_1",
    ]);
  });

  it("resolves initialReading, finalReading from last entered interval, and meter cleanly", () => {
    const partialDay = makeEntry({
      initialReading: 1000,
      r1Reading: 1200,
      r2Reading: 1350,
      r3Reading: null,
      r4Reading: null,
      r5Reading: null,
      r6Reading: null,
      totalProduction: 350,
    });
    expect(resolveReadingIntervalRange(partialDay)).toEqual({
      initialReading: 1000,
      finalReading: 1350,
      meter: 350,
    });

    const missingIntervals = makeEntry({
      initialReading: 500,
      r1Reading: null,
      r2Reading: null,
      totalProduction: 225,
    });
    expect(resolveReadingIntervalRange(missingIntervals)).toEqual({
      initialReading: 500,
      finalReading: 725,
      meter: 225,
    });
  });
});
