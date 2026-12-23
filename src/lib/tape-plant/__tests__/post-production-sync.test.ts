import { describe, it, expect } from "vitest";
import {
  buildAllShiftsPostProductionEntries,
  buildSingleShiftPostProductionEntries,
} from "../post-production-sync";
import { generatePostProductionSheetHtml } from "../print-post-production-sheet";

const SHIFTS = [
  { id: "shift-day", name: "Day", isNightShift: false },
  { id: "shift-night", name: "Night", isNightShift: true },
];

describe("Tape Plant Post-Production Day/Night Carryover & ALL Aggregation", () => {
  const basePlans = [
    {
      id: "plan-both-1",
      shiftId: "shift-day",
      recipeQuality: "LOCAL/LPP/Y/500/64/HC",
      plannedQtyKg: 3000,
      isDayNight: true,
      shift: SHIFTS[0],
    },
    {
      id: "plan-day-only",
      shiftId: "shift-day",
      recipeQuality: "UTCL/LPP/Y/500/67/S1",
      plannedQtyKg: 2000,
      isDayNight: false,
      shift: SHIFTS[0],
    },
    {
      id: "plan-night-only",
      shiftId: "shift-night",
      recipeQuality: "AMB/PP/WHT/500/76/S1",
      plannedQtyKg: 1500,
      isDayNight: false,
      shift: SHIFTS[1],
    },
  ];

  const basePostProds = [
    {
      shiftId: "shift-day",
      shift: SHIFTS[0],
      entries: [
        {
          id: "plan-both-1",
          planId: "plan-both-1",
          recipeQuality: "LOCAL/LPP/Y/500/64/HC",
          plannedProductionKg: 3000,
          productionDoneKg: 1024,
          wasteKg: 29,
          remarks: "Day run",
        },
        {
          id: "plan-day-only",
          planId: "plan-day-only",
          recipeQuality: "UTCL/LPP/Y/500/67/S1",
          plannedProductionKg: 2000,
          productionDoneKg: 2191,
          wasteKg: 67,
        },
      ],
    },
    {
      shiftId: "shift-night",
      shift: SHIFTS[1],
      entries: [
        {
          id: "plan-both-1",
          planId: "plan-both-1",
          recipeQuality: "LOCAL/LPP/Y/500/64/HC",
          plannedProductionKg: 1976,
          productionDoneKg: 1500,
          wasteKg: 35,
          remarks: "Night run",
        },
        {
          id: "plan-night-only",
          planId: "plan-night-only",
          recipeQuality: "AMB/PP/WHT/500/76/S1",
          plannedProductionKg: 1500,
          productionDoneKg: 1400,
          wasteKg: 20,
        },
      ],
    },
  ];

  it("marks Day+Night runs and reduces Night Shift planned target by Day Shift production", () => {
    const dayView = buildSingleShiftPostProductionEntries({
      shiftId: "shift-day",
      shiftName: "Day",
      allPlans: basePlans,
      allPostProds: basePostProds,
      shifts: SHIFTS,
    });

    const dayBoth = dayView.entries.find((e) => e.recipeQuality === "LOCAL/LPP/Y/500/64/HC")!;
    expect(dayBoth.isDayNight).toBe(true);
    expect(dayBoth.shiftName).toBe("Day + Night (24h)");
    expect(dayBoth.plannedProductionKg).toBe(3000);
    expect(dayBoth.productionDoneKg).toBe(1024);
    expect(dayBoth.wasteKg).toBe(29);

    const nightView = buildSingleShiftPostProductionEntries({
      shiftId: "shift-night",
      shiftName: "Night",
      allPlans: basePlans,
      allPostProds: basePostProds,
      shifts: SHIFTS,
    });

    const nightBoth = nightView.entries.find((e) => e.recipeQuality === "LOCAL/LPP/Y/500/64/HC")!;
    expect(nightBoth.isDayNight).toBe(true);
    expect(nightBoth.shiftName).toBe("Day + Night (24h)");
    expect(nightBoth.originalPlannedKg).toBe(3000);
    expect(nightBoth.carryoverDoneKg).toBe(1024);
    expect(nightBoth.carryoverWasteKg).toBe(29);
    // Remaining target in Night = 3000 - 1024 = 1976; Done - Planned = 1500 - 1976 = -476
    expect(nightBoth.plannedProductionKg).toBe(1976);
    expect(nightBoth.productionDoneKg).toBe(1500);
    expect(nightBoth.gapKg).toBe(-476);
    expect(nightBoth.wasteKg).toBe(35);

    const nightSingle = nightView.entries.find((e) => e.recipeQuality === "AMB/PP/WHT/500/76/S1")!;
    expect(nightSingle.isDayNight).toBe(false);
    expect(nightSingle.shiftName).toBe("Night");
    expect(nightSingle.plannedProductionKg).toBe(1500);
  });

  it("sums Day + Night Done and Waste together for Both-Shift runs in ALL view without dropping Night", () => {
    const allView = buildAllShiftsPostProductionEntries({
      allPlans: basePlans,
      allPostProds: basePostProds,
      shifts: SHIFTS,
    });

    expect(allView.entries).toHaveLength(3);

    const both = allView.entries.find((e) => e.recipeQuality === "LOCAL/LPP/Y/500/64/HC")!;
    expect(both.isDayNight).toBe(true);
    expect(both.shiftName).toBe("Day + Night (24h)");
    expect(both.plannedProductionKg).toBe(3000);
    expect(both.productionDoneKg).toBe(2524); // 1024 + 1500
    expect(both.wasteKg).toBe(64); // 29 + 35
    expect(both.gapKg).toBe(-476); // 2524 - 3000 (shortfall)
    expect(both.netProductionKg).toBe(2460); // 2524 - 64
    expect(both.shiftBreakdown).toEqual({
      dayDoneKg: 1024,
      nightDoneKg: 1500,
      dayWasteKg: 29,
      nightWasteKg: 35,
    });

    const daySingle = allView.entries.find((e) => e.recipeQuality === "UTCL/LPP/Y/500/67/S1")!;
    expect(daySingle.shiftName).toBe("Day");
    expect(daySingle.productionDoneKg).toBe(2191);

    const nightSingle = allView.entries.find((e) => e.recipeQuality === "AMB/PP/WHT/500/76/S1")!;
    expect(nightSingle.shiftName).toBe("Night");
    expect(nightSingle.productionDoneKg).toBe(1400);
  });

  it("clamps Night remaining target to 0 when Day Shift already met or exceeded the 24h target", () => {
    const overDayPostProds = [
      {
        shiftId: "shift-day",
        shift: SHIFTS[0],
        entries: [
          {
            planId: "plan-both-1",
            recipeQuality: "LOCAL/LPP/Y/500/64/HC",
            productionDoneKg: 3200,
            wasteKg: 50,
          },
        ],
      },
    ];
    const nightView = buildSingleShiftPostProductionEntries({
      shiftId: "shift-night",
      shiftName: "Night",
      allPlans: [basePlans[0]],
      allPostProds: overDayPostProds,
      shifts: SHIFTS,
    });
    expect(nightView.entries[0].plannedProductionKg).toBe(0);
    expect(nightView.entries[0].carryoverDoneKg).toBe(3200);
  });

  it("renders DAY+NIGHT, DAY, and NIGHT shift badges in Post-Production print HTML", () => {
    const allView = buildAllShiftsPostProductionEntries({
      allPlans: basePlans,
      allPostProds: basePostProds,
      shifts: SHIFTS,
    });
    const html = generatePostProductionSheetHtml({
      date: "2026-12-19",
      shiftName: "All Shifts (Day + Night)",
      status: "SUBMITTED",
      entries: allView.entries,
    });
    expect(html).toContain("DAY+NIGHT");
    expect(html).toContain("DAY");
    expect(html).toContain("NIGHT");
  });
});
