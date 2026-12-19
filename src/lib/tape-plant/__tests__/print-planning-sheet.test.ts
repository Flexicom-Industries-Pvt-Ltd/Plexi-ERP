import { describe, it, expect } from "vitest";
import { generatePlanningSheetHtml, TapePlanningPrintData } from "../print-planning-sheet";

describe("Tape Plant Minimalist Planning Sheet Print Engine", () => {
  const mockPlanningData: TapePlanningPrintData = {
    date: "2026-09-24",
    shiftName: "Shift A (06:00 - 14:00)",
    status: "APPROVED",
    plans: [
      {
        id: "plan-1",
        recipeQuality: "LPP-500-YL-01",
        tapeType: "LPP",
        denier: 600,
        tapeWidth: 500,
        strength: 4.8,
        eloPercent: 22,
        bobbinMarking: "RED-BAND",
        colour: "YL (Yellow)",
        spacerSize: "1.2mm",
        requiredAsh: 1.5,
        ashPercent: 1.4,
        plannedQtyKg: 1200,
        omega: "W-3",
        vistPercent: 0,
        remarks: "Primary extrusion batch",
        materials: [
          { material: "PP", quantity: 960, percentage: 80 },
          { material: "CC", quantity: 120, percentage: 10 },
          { material: "MB", quantity: 60, percentage: 5 },
          { material: "RP1", quantity: 60, percentage: 5 },
        ],
      },
      {
        id: "plan-2",
        recipeQuality: "PP-700-NAT-02",
        tapeType: "PP",
        denier: 700,
        tapeWidth: 600,
        strength: 5.2,
        eloPercent: 25,
        bobbinMarking: "BLUE-BAND",
        colour: "Natural",
        spacerSize: "1.5mm",
        requiredAsh: 2.0,
        ashPercent: 1.8,
        plannedQtyKg: 800,
        omega: "W-4",
        vistPercent: 0,
        remarks: "Secondary batch",
        materials: [
          { material: "PP", quantity: 600, percentage: 75 },
          { material: "CC", quantity: 80, percentage: 10 },
          { material: "HD RP", quantity: 80, percentage: 10 },
          { material: "TPT", quantity: 40, percentage: 5 },
        ],
      },
    ],
  };

  it("should generate valid HTML document with standard DOCTYPE, logo, and title", () => {
    const html = generatePlanningSheetHtml(mockPlanningData);
    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain("<title>Tape Plant Production Plan - TP-PLN-20260924-SHIFTA(06:00-14:00)</title>");
    expect(html).toContain("Flexicom Industries Pvt. Ltd.");
    expect(html).toContain('src="/logo.png"');
    expect(html).toContain("TAPE PLANT PRODUCTION PLAN");
  });

  it("should enforce A4 landscape print styling and compact margins", () => {
    const html = generatePlanningSheetHtml(mockPlanningData);
    expect(html).toContain("size: A4 landscape;");
    expect(html).toContain("margin: 4mm 5mm;");
    expect(html).toContain(".avoid-break");
  });

  it("should render Box 1: 1. QUALITY NAME AND SPECIFICATION with machine parameters and Shift column", () => {
    const html = generatePlanningSheetHtml(mockPlanningData);
    expect(html).toContain("1. QUALITY NAME AND SPECIFICATION");
    expect(html).toContain(">Shift<");
    expect(html).toContain(">RP Mode<");
    expect(html).toContain("With RP");
    expect(html).toContain("LPP-500-YL-01");
    expect(html).toContain("PP-700-NAT-02");
    expect(html).toContain("600");
    expect(html).toContain("700");
    expect(html).toContain("YL (Yellow)");
    expect(html).toContain("RED-BAND");
    expect(html).toContain("2,000 KG"); // Total planned output sum
  });

  it("should render Box 2: 2. RAW MATERIAL RECIPE AND QUANTITY with Shift column and separate KG and % columns", () => {
    const html = generatePlanningSheetHtml(mockPlanningData);
    expect(html).toContain("2. RAW MATERIAL RECIPE AND QUANTITY");
    expect(html).toContain(">Quality Name<");
    expect(html).toContain(">Shift<");
    expect(html).toContain(">PP<");
    expect(html).toContain(">CC<");
    expect(html).toContain(">LDPE 040<");
    expect(html).toContain(">RP White<");
    expect(html).toContain(">RP Yellow<");
    expect(html).toContain(">Mixed RP<");
    expect(html).toContain(">Natural RP<");
    expect(html).toContain("960");
    expect(html).toContain("80%");
    expect(html).toContain("600");
    expect(html).toContain("75%");
    expect(html).toContain("1,560"); // Total PP sum
  });

  it("should render Box 3: 3. RAW MATERIAL SUMMARY with columnar totals and composition percentages", () => {
    const html = generatePlanningSheetHtml(mockPlanningData);
    expect(html).toContain("3. RAW MATERIAL SUMMARY");
    expect(html).toContain("Total Planned Qty (KG)");
    expect(html).toContain("Overall Composition (%)");
    expect(html).toContain("1,560 KG"); // PP aggregate
    expect(html).toContain("200 KG"); // CC aggregate
    expect(html).toContain("2,000 KG"); // Total batch
    expect(html).toContain("100.0%");
  });

  it("should render sign-off authorization block with all 3 signatures", () => {
    const html = generatePlanningSheetHtml(mockPlanningData);
    expect(html).toContain("Prepared By (Shift Operator / In-Charge)");
    expect(html).toContain("Verified By (Quality Control / Lab)");
    expect(html).toContain("Approved By (Plant Supervisor / Manager)");
  });

  it("should accurately calculate decimal formulation totals and summary percentages matching complex production plans", () => {
    const multiRecipeData: TapePlanningPrintData = {
      date: "2026-09-25",
      shiftName: "Day Shift (08:00 - 20:00)",
      status: "APPROVED",
      plans: [
        {
          id: "p1",
          recipeQuality: "UTCL/PP/YL/75.5/495/S1",
          tapeType: "PP",
          denier: 75.5,
          tapeWidth: 495,
          strength: 4.5,
          eloPercent: 20,
          bobbinMarking: "YL",
          colour: "YL",
          spacerSize: "1.2mm",
          requiredAsh: 1.5,
          ashPercent: 1.5,
          plannedQtyKg: 4000,
          omega: "W-1",
          vistPercent: 0,
          remarks: "",
          materials: [
            { material: "PP", quantity: 3560, percentage: 89 },
            { material: "CC", quantity: 200, percentage: 5 },
            { material: "MB", quantity: 40, percentage: 1 },
            { material: "RP1", quantity: 120, percentage: 3 },
            { material: "RP2", quantity: 80, percentage: 2 },
          ],
        },
        {
          id: "p2",
          recipeQuality: "BVCL/PP/YL/75.5/495/HC",
          tapeType: "PP",
          denier: 75.5,
          tapeWidth: 495,
          strength: 4.8,
          eloPercent: 22,
          bobbinMarking: "YL-HC",
          colour: "YL",
          spacerSize: "1.2mm",
          requiredAsh: 1.8,
          ashPercent: 1.8,
          plannedQtyKg: 1500,
          omega: "W-2",
          vistPercent: 0,
          remarks: "",
          materials: [
            { material: "PP", quantity: 847.5, percentage: 56.5 },
            { material: "CC", quantity: 330, percentage: 22 },
            { material: "MB", quantity: 37.5, percentage: 2.5 },
            { material: "RP1", quantity: 75, percentage: 5 },
            { material: "RP2", quantity: 195, percentage: 13 },
            { material: "TPT", quantity: 15, percentage: 1 },
          ],
        },
        {
          id: "p3",
          recipeQuality: "WOND/LPP/WHT/69/500/S1",
          tapeType: "LPP",
          denier: 69,
          tapeWidth: 500,
          strength: 5.0,
          eloPercent: 24,
          bobbinMarking: "WHT",
          colour: "WHT",
          spacerSize: "1.0mm",
          requiredAsh: 1.2,
          ashPercent: 1.2,
          plannedQtyKg: 9500,
          omega: "W-3",
          vistPercent: 0,
          remarks: "",
          materials: [
            { material: "PP", quantity: 8550, percentage: 90 },
            { material: "CC", quantity: 475, percentage: 5 },
            { material: "RP1", quantity: 475, percentage: 5 },
          ],
        },
      ],
    };

    const html = generatePlanningSheetHtml(multiRecipeData);
    // Table 2 footer sums
    expect(html).toContain("12,957.5"); // PP total sum
    expect(html).toContain("1,005"); // CC total sum
    expect(html).toContain("77.5"); // MB total sum
    expect(html).toContain("670"); // RP1 total sum
    expect(html).toContain("275"); // RP2 total sum
    expect(html).toContain("15"); // TPT total sum
    expect(html).toContain("15,000 KG"); // Batch Total sum

    // Table 3 Raw Material Summary rows
    expect(html).toContain("12,957.5 KG");
    expect(html).toContain("1,005 KG");
    expect(html).toContain("77.5 KG");
    expect(html).toContain("670 KG");
    expect(html).toContain("275 KG");
    expect(html).toContain("15 KG");
    expect(html).toContain("86.4%"); // PP composition
    expect(html).toContain("6.7%"); // CC composition
    expect(html).toContain("100.0%"); // Total composition
  });

  it("should handle empty recipe plan gracefully", () => {
    const emptyData: TapePlanningPrintData = {
      date: "2026-09-24",
      shiftName: "Shift B",
      status: "DRAFT",
      plans: [],
    };
    const html = generatePlanningSheetHtml(emptyData);
    expect(html).toContain("No recipe plan runs defined for this shift");
    expect(html).toContain("0 KG");
  });

  it("should resolve Shift CUIDs via shifts lookup and never print raw DB CUIDs", () => {
    const shifts = [
      { id: "cmu6lhvwo000304lblj0wo94b", name: "Day" },
      { id: "cmudm6q6m000004ldgozwglsl", name: "Night" },
    ];
    const html = generatePlanningSheetHtml({
      date: "2026-12-19",
      shiftName: "All Shifts (Day + Night)",
      status: "SAVED",
      shifts,
      plans: [
        {
          id: "r1",
          recipeQuality: "LOCAL/LPP/Y/500/64/HC",
          tapeType: "LPP",
          denier: 845,
          tapeWidth: 2.98,
          strength: 4.2,
          eloPercent: 24,
          bobbinMarking: "GREEN",
          colour: "Yellow",
          spacerSize: "7.15",
          requiredAsh: 27.33,
          ashPercent: 27.44,
          plannedQtyKg: 2000,
          omega: "",
          vistPercent: "",
          remarks: "",
          shiftId: "cmu6lhvwo000304lblj0wo94b",
          materials: [],
        },
        {
          id: "r2",
          recipeQuality: "UTCL/PP/Y/490/76/S1",
          tapeType: "PP",
          denier: 840,
          tapeWidth: 2.45,
          strength: 4.75,
          eloPercent: 22,
          bobbinMarking: "RED",
          colour: "Yellow",
          spacerSize: "6.15",
          requiredAsh: 5.5,
          ashPercent: 5.52,
          plannedQtyKg: 1500,
          omega: "",
          vistPercent: "",
          remarks: "",
          shiftId: "cmudm6q6m000004ldgozwglsl",
          materials: [],
        },
      ],
    });

    expect(html).not.toContain("CMU6LHVWO000304LBLJ0WO94B");
    expect(html).not.toContain("CMUDM6Q6M000004LDGOZWGLSL");
    expect(html).toContain(">DAY<");
    expect(html).toContain(">NIGHT<");
  });
});
