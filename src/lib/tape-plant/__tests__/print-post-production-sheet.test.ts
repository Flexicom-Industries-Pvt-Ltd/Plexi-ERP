import { describe, it, expect } from "vitest";
import {
  generatePostProductionSheetHtml,
  PostProductionPrintData,
} from "../print-post-production-sheet";
import {
  TAPE_PLANT_LPP_SHIFT_CAPACITY_KG,
  TAPE_PLANT_PP_SHIFT_CAPACITY_KG,
  computeProductionGapKg,
  computeTapePlantEfficiency,
  computeTapePlantShiftEfficiencyBreakdown,
  formatBreakdownHours,
  formatSignedKg,
  resolveTapePlantCapacityKg,
} from "../post-production-sync";

describe("Tape Plant Post Production Print Engine", () => {
  const mockData: PostProductionPrintData = {
    date: "2026-09-28",
    shiftName: "Day Shift",
    operatorName: "Sunil Verma",
    status: "SUBMITTED",
    entries: [
      {
        id: "entry-1",
        recipeQuality: "FERRUS/LPP/WH/450/57/S1",
        plannedProductionKg: 2500,
        productionDoneKg: 2480,
        gapKg: 20,
        wasteKg: 35,
        wastePercent: 1.41,
        netProductionKg: 2445,
        remarks: "Smooth run, nominal trimming waste",
      },
      {
        id: "entry-2",
        recipeQuality: "AMB/PP/WH/500/76/S1",
        plannedProductionKg: 3000,
        productionDoneKg: 3050,
        gapKg: -50,
        wasteKg: 42,
        wastePercent: 1.38,
        netProductionKg: 3008,
        remarks: "Exceeded target",
      },
    ],
  };

  it("should generate valid printable HTML with DOCTYPE, logo, company title, and doc ref", () => {
    const html = generatePostProductionSheetHtml(mockData);

    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain("logo.png");
    expect(html).toContain("FLEXICOM INDUSTRIES PVT. LIMITED");
    expect(html).toContain("DAILY TAPE PLANT POST-PRODUCTION REPORT");
    expect(html).toContain("TP-PP-20260928-DAYSHIFT");
    expect(html).toContain("Sunil Verma");
    expect(html).toContain("Day Shift");
  });

  it("should correctly compute and render aggregate KPIs", () => {
    const html = generatePostProductionSheetHtml(mockData);

    // Total planned: 2500 + 3000 = 5500
    expect(html).toContain("5,500");
    // Total done: 2480 + 3050 = 5530
    expect(html).toContain("5,530");
    // Total waste: 35 + 42 = 77
    expect(html).toContain("77");
    // Net output: 5530 - 77 = 5453
    expect(html).toContain("5,453");
    // Gap: Done (5530) - Planned (5500) = +30 surplus
    expect(html).toContain("+30");
    // Mixed LPP (2480 / 8907 = 27.843%) + PP (3050 / 10302 = 29.606%) -> 57.4% of 12h shift capacity
    expect(html).toContain("57.4%");
  });

  it("calculates quality-specific PP (10,302 KG) & LPP (8,907 KG) efficiency and signed Done-Planned gap", () => {
    expect(TAPE_PLANT_PP_SHIFT_CAPACITY_KG).toBe(10302);
    expect(TAPE_PLANT_LPP_SHIFT_CAPACITY_KG).toBe(8907);

    // Single PP quality (12h)
    const ppOnly = computeTapePlantShiftEfficiencyBreakdown([
      { recipeQuality: "BVCL / PP / Y / 490 / 76 / HC", productionDoneKg: 5151 },
    ]);
    expect(ppOnly.overallEfficiency).toBe(50);

    // Single LPP quality (12h)
    const lppOnly = computeTapePlantShiftEfficiencyBreakdown([
      { recipeQuality: "LOCAL / LPP / Y / 500 / 64 / HC", productionDoneKg: 8907 },
    ]);
    expect(lppOnly.overallEfficiency).toBe(100);

    // Mixed 12h shift (half PP + half LPP = 100% of 12h machine capacity)
    const mixed12h = computeTapePlantShiftEfficiencyBreakdown([
      { recipeQuality: "AMB / PP / WHT / 500 / 76 / S1", productionDoneKg: 5151 },
      { recipeQuality: "FERRUS / LPP / WH / 450 / 57 / S1", productionDoneKg: 4453.5 },
    ]);
    expect(mixed12h.ppEfficiency).toBe(50);
    expect(mixed12h.lppEfficiency).toBe(50);
    expect(mixed12h.overallEfficiency).toBe(100);

    // 24h ALL shifts view: Day ran 9,142 KG PP (88.7% of 12h) + Night ran 7,776 KG LPP (87.3% of 12h) -> 88.0% of 24h
    const mixed24h = computeTapePlantShiftEfficiencyBreakdown(
      [
        { recipeQuality: "BVCL/PP/Y/490/76/HC", productionDoneKg: 9142 },
        { recipeQuality: "AMB-NVCO/LPP/WHT/500/64/S1", productionDoneKg: 7776 },
      ],
      { shiftId: "ALL", shiftName: "All Shifts (Day + Night)" }
    );
    expect(mixed24h.ppEfficiency).toBe(44.4);
    expect(mixed24h.lppEfficiency).toBe(43.7);
    expect(mixed24h.overallEfficiency).toBe(88);

    // 24h ALL shifts view scales capacities 2x (PP: 20,604, LPP: 17,814)
    expect(
      resolveTapePlantCapacityKg({ recipeQuality: "AMB/PP", shiftId: "ALL", shiftName: "All Shifts (Day + Night)" })
    ).toBe(20604);
    expect(
      resolveTapePlantCapacityKg({ recipeQuality: "FERRUS/LPP", shiftId: "ALL", shiftName: "All Shifts (Day + Night)" })
    ).toBe(17814);
    expect(computeTapePlantEfficiency(10302, 20604)).toBe(50);

    // Signed Gap: Done - Planned (+ for surplus, - for shortfall)
    expect(computeProductionGapKg(3758, 3000)).toBe(758);
    expect(formatSignedKg(758)).toBe("+758");
    expect(computeProductionGapKg(16918, 18000)).toBe(-1082);
    expect(formatSignedKg(-1082)).toBe("-1,082");
  });

  it("deducts breakdown minutes from shift duration & capacity and prints Breakdown Hours & Reason", () => {
    expect(formatBreakdownHours(90)).toBe("1.50 hrs");

    // Screenshot scenario: 6,653 KG LPP in 12h shift -> 74.7% with 0m breakdown
    const noBd = computeTapePlantShiftEfficiencyBreakdown([
      { recipeQuality: "STYM / LPP / YL / 500 / 64 / HC", productionDoneKg: 6653 },
    ]);
    expect(noBd.overallEfficiency).toBe(74.7);
    expect(noBd.lppCapacityKg).toBe(8907);

    // 120 mins (2.00 hrs) breakdown -> running 10h / 12h -> target deducted to 7,422.5 KG -> 89.6% efficiency
    const withBd = computeTapePlantShiftEfficiencyBreakdown(
      [{ recipeQuality: "STYM / LPP / YL / 500 / 64 / HC", productionDoneKg: 6653 }],
      { breakdownMinutes: 120 }
    );
    expect(withBd.breakdownMinutes).toBe(120);
    expect(withBd.breakdownHours).toBe(2);
    expect(withBd.runningMinutes).toBe(600);
    expect(withBd.runningHours).toBe(10);
    expect(withBd.lppCapacityKg).toBe(7422.5);
    expect(withBd.overallEfficiency).toBe(89.6);

    const html = generatePostProductionSheetHtml({
      ...mockData,
      breakdownMinutes: 90,
      breakdownReason: "Power Cut",
    });
    expect(html).toContain("Breakdown Hours");
    expect(html).toContain("1.50 hrs");
    expect(html).toContain("90 mins");
    expect(html).toContain("Power Cut");
  });

  it("should render per-recipe entries and official sign-offs", () => {
    const html = generatePostProductionSheetHtml(mockData);

    expect(html).toContain("FERRUS/LPP/WH/450/57/S1");
    expect(html).toContain("AMB/PP/WH/500/76/S1");
    expect(html).toContain("Shift Operator (Data Entry)");
    expect(html).toContain("Shift Supervisor / In-Charge");
    expect(html).toContain("Production Manager / Plant Head");
  });

  it("should handle empty entries gracefully without crashing", () => {
    const html = generatePostProductionSheetHtml({
      date: "2026-09-28",
      shiftName: "Night Shift",
      status: "SAVED",
      entries: [],
    });

    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain("No recipe entries recorded for this shift");
  });
});
