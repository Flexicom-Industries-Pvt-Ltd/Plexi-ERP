import { describe, expect, it } from "vitest";
import {
  computePrintedRollStockSummary,
  PrintedRollStockItem,
} from "../printed-roll-stock-types";
import {
  buildConsumedPrintingRollSet,
  isRollConsumedByPrinting,
  parseLoomNumberFromSearch,
  parseSafeLoomNumberFilter,
} from "@/lib/lamination/roll-stock-sync";

describe("Printed Roll Stock & Printing Roll Consumption Sync", () => {
  it("tracks consumed printed roll numbers case-insensitively across LAM and Loom stocks", () => {
    const consumed = buildConsumedPrintingRollSet([
      { rollNumber: "ROL-202612-00092" },
      { rollNumber: "  rol-202612-00095 " },
      { rollNumber: "" },
    ]);

    expect(isRollConsumedByPrinting("rol-202612-00092", consumed)).toBe(true);
    expect(isRollConsumedByPrinting("ROL-202612-00095", consumed)).toBe(true);
    expect(isRollConsumedByPrinting("ROL-202612-00099", consumed)).toBe(false);
  });

  it("computes LAM vs UNLAM breakdown and Quality-Wise totals accurately", () => {
    const sampleRolls: PrintedRollStockItem[] = [
      {
        id: "1",
        sequence: 1,
        rollNumber: "ROL-202612-00092",
        loomNumber: "88 S1",
        companyName: "Ultratech",
        unitName: "Roorkee",
        partyDisplayName: "Ultratech - Roorkee",
        grade: "OPC",
        drumSize: "620mm",
        quality: "UTCL/PP/Y/490/76/S1",
        qualityId: "Q001",
        stockType: "LAM",
        productionMeter: 6000,
        printMeter: 6050,
        varianceMeter: 50,
        netWeightKg: 600,
        avgWeightGsm: 100,
        coatingGsm: 18,
        date: "2026-12-25",
        shiftName: "Day Shift",
        machineNo: "Machine-1",
        operatorName: "Op1",
        supervisorName: "Sup1",
        reportId: "rep1",
        status: "SUBMITTED",
        remarks: "",
      },
      {
        id: "2",
        sequence: 2,
        rollNumber: "ROL-202612-00093",
        loomNumber: "18 S2",
        companyName: "Ambuja",
        unitName: "Nalagarh",
        partyDisplayName: "Ambuja - Nalagarh",
        grade: "S1",
        drumSize: "600mm",
        quality: "AMB/PP/WHT/500/76/S1",
        qualityId: "Q002",
        stockType: "UNLAM",
        productionMeter: 4000,
        printMeter: 4000,
        varianceMeter: 0,
        netWeightKg: 400,
        avgWeightGsm: 100,
        coatingGsm: null,
        date: "2026-12-25",
        shiftName: "Night Shift",
        machineNo: "Machine-2",
        operatorName: "Op2",
        supervisorName: "Sup2",
        reportId: "rep2",
        status: "DRAFT",
        remarks: "",
      },
    ];

    const summary = computePrintedRollStockSummary(sampleRolls);
    expect(summary.totalRolls).toBe(2);
    expect(summary.lamRollsCount).toBe(1);
    expect(summary.unlamRollsCount).toBe(1);
    expect(summary.machine1RollsCount).toBe(1);
    expect(summary.machine2RollsCount).toBe(1);
    expect(summary.totalPrintMeters).toBe(10050);
    expect(summary.totalNetWeightKg).toBe(1000);
    expect(summary.uniqueQualitiesCount).toBe(2);
    expect(summary.uniqueCompaniesCount).toBe(2);
    expect(summary.qualityBreakdown[0].lamRollsCount).toBe(1);
    expect(summary.qualityBreakdown[1].unlamRollsCount).toBe(1);
  });

  it("safely ignores oversized roll-number digits instead of overflowing PostgreSQL INT4 loomNumber queries", () => {
    expect(parseLoomNumberFromSearch("ROL-202612-00110")).toBeNull();
    expect(parseLoomNumberFromSearch("20261200110")).toBeNull();
    expect(parseLoomNumberFromSearch("88")).toBe(88);
    expect(parseLoomNumberFromSearch("#42")).toBe(42);
    expect(parseLoomNumberFromSearch("Loom 12")).toBe(12);
    expect(parseSafeLoomNumberFilter("20261200110")).toBeNull();
    expect(parseSafeLoomNumberFilter("88")).toBe(88);
  });
});
