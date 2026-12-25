import { describe, it, expect } from "vitest";
import {
  buildConsumedLoomRollFilter,
  isLoomRollConsumed,
} from "../roll-stock-sync";
import {
  computeLamRollStockSummary,
  LamRollStockItem,
} from "../lam-roll-stock-types";
import { generateLamRollStockHtml } from "../print-lam-roll-stock";

describe("Loom -> Lamination Roll Stock Deduction", () => {
  it("matches consumed loom rolls by cutting entry ID or case-insensitive roll number", () => {
    const filter = buildConsumedLoomRollFilter([
      { loomRollCuttingEntryId: "cut-1", rollNumber: "ROL-101" },
      { loomRollCuttingEntryId: null, rollNumber: " rol-102 " },
    ]);

    expect(isLoomRollConsumed({ id: "cut-1", rollNumber: "OTHER" }, filter)).toBe(true);
    expect(isLoomRollConsumed({ id: "cut-99", rollNumber: "rol-101" }, filter)).toBe(true);
    expect(isLoomRollConsumed({ id: "cut-2", rollNumber: "ROL-102" }, filter)).toBe(true);
    expect(isLoomRollConsumed({ id: "cut-3", rollNumber: "ROL-103" }, filter)).toBe(false);
  });
});

describe("Lam Roll Stock Summary & Printable HTML", () => {
  const sampleRolls: LamRollStockItem[] = [
    {
      id: "lam-1",
      rollNumber: "ROL-101",
      loomNumber: 12,
      size: "64",
      quality: "AMB/PP/WH/500",
      rollMeter: 5000,
      netWeightBefore: 350,
      avgWeightBefore: 70,
      productionMeter: 4950,
      netWeightAfter: 449,
      weightDiffKg: 99,
      avgWeightAfter: 90.7,
      coating: 20,
      remarks: "",
      date: "2026-12-25",
      shiftName: "Day Shift",
      operatorName: "Raju",
      supervisorName: "Sharma",
      contractorName: "In-House",
      reportId: "rep-1",
      status: "SUBMITTED",
    },
    {
      id: "lam-2",
      rollNumber: "ROL-102",
      loomNumber: 18,
      size: "64",
      quality: "AMB/PP/WH/500",
      rollMeter: 3000,
      netWeightBefore: 210,
      avgWeightBefore: 70,
      productionMeter: 3050,
      netWeightAfter: 271,
      weightDiffKg: 61,
      avgWeightAfter: 88.9,
      coating: 20,
      remarks: "",
      date: "2026-12-25",
      shiftName: "Day Shift",
      operatorName: "Raju",
      supervisorName: "Sharma",
      contractorName: "In-House",
      reportId: "rep-1",
      status: "SUBMITTED",
    },
    {
      id: "lam-3",
      rollNumber: "ROL-103",
      loomNumber: 5,
      size: "76",
      quality: "UTCL/LPP/Y/500",
      rollMeter: 4000,
      netWeightBefore: 280,
      avgWeightBefore: 70,
      productionMeter: 4000,
      netWeightAfter: 360,
      weightDiffKg: 80,
      avgWeightAfter: 90,
      coating: 20,
      remarks: "Clean run",
      date: "2026-12-25",
      shiftName: "Night Shift",
      operatorName: "Suresh",
      supervisorName: "Sharma",
      contractorName: "In-House",
      reportId: "rep-2",
      status: "APPROVED",
    },
  ];

  it("computes overall totals and quality-wise breakdown accurately", () => {
    const summary = computeLamRollStockSummary(sampleRolls);

    expect(summary.totalRolls).toBe(3);
    expect(summary.uniqueQualitiesCount).toBe(2);
    expect(summary.totalInputMeters).toBe(12000);
    expect(summary.totalOutputMeters).toBe(12000);
    expect(summary.totalInputWeightKg).toBe(840);
    expect(summary.totalOutputWeightKg).toBe(1080);
    expect(summary.totalWeightDiffKg).toBe(240);
    expect(summary.avgCoating).toBe(20);

    expect(summary.qualityBreakdown[0]).toMatchObject({
      quality: "AMB/PP/WH/500",
      rollsCount: 2,
      totalOutputMeters: 8000,
      totalInputWeightKg: 560,
      totalOutputWeightKg: 720,
      totalWeightDiffKg: 160,
    });
    expect(summary.qualityBreakdown[1]).toMatchObject({
      quality: "UTCL/LPP/Y/500",
      rollsCount: 1,
      totalOutputMeters: 4000,
      totalOutputWeightKg: 360,
      totalWeightDiffKg: 80,
    });
  });

  it("renders Quality-Wise and Roll-Wise sections cleanly in print HTML", () => {
    const summary = computeLamRollStockSummary(sampleRolls);
    const html = generateLamRollStockHtml({ rolls: sampleRolls, summary });

    expect(html).toContain("Quality-Wise Laminated Stock Breakdown");
    expect(html).toContain("Roll-Wise Laminated Stock Inventory (3 Rolls)");
    expect(html).toContain("AMB/PP/WH/500");
    expect(html).toContain("ROL-101");
    expect(html).toContain("+240.0");
  });
});
