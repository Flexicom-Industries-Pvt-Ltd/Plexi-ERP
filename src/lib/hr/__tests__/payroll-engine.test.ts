import { describe, it, expect } from "vitest";
import { HrCategory, HrPayType } from "@/generated/prisma";
import {
  computeAdvanceEligibility,
  computeCompensationRates,
  computeMonthlyPayroll,
  computePresentDayCredit,
  extractFourPunches,
  inferHrCategory,
  isCountablePresentCode,
} from "../payroll-engine";

describe("HR Payroll & Calculation Engine", () => {
  it("computes monthly per-day (/26) and per-hour (/12) rates matching Combined Sheet", () => {
    const rates = computeCompensationRates(HrPayType.MONTHLY, 26000);
    expect(rates.pDayRate).toBe(1000);
    expect(rates.pHrsRate).toBeCloseTo(83.3333, 3);

    const ajeet = computeCompensationRates(HrPayType.MONTHLY, 20000);
    expect(ajeet.pDayRate).toBeCloseTo(769.2308, 3);
    expect(ajeet.pHrsRate).toBeCloseTo(64.1026, 3);
  });

  it("computes daily-rated worker rates directly without /26 divisor", () => {
    const winder = computeCompensationRates(HrPayType.DAILY, 625);
    expect(winder.pDayRate).toBe(625);
    expect(winder.pHrsRate).toBeCloseTo(52.0833, 3);

    const helperF = computeCompensationRates(HrPayType.DAILY, 503);
    expect(helperF.pDayRate).toBe(503);
    expect(helperF.pHrsRate).toBeCloseTo(41.9167, 3);
  });

  it("computes fractional Present Day credit on 12h basis (including 10h Female Helper shift)", () => {
    expect(computePresentDayCredit(12)).toBe(1);
    expect(computePresentDayCredit(10)).toBe(0.8333);
    expect(computePresentDayCredit(179.4833)).toBeCloseTo(14.9569, 3);
  });

  it("extracts 1, 2, 3, and 4 floor-register punches cleanly", () => {
    const t = [
      new Date("2026-12-23T02:30:00Z"),
      new Date("2026-12-23T07:00:00Z"),
      new Date("2026-12-23T07:30:00Z"),
      new Date("2026-12-23T14:30:00Z"),
    ];
    expect(extractFourPunches([t[0]])).toEqual({ firstIn: t[0] });
    expect(extractFourPunches([t[0], t[3]])).toEqual({ firstIn: t[0], lastOut: t[3] });
    expect(extractFourPunches([t[0], t[1], t[3]])).toEqual({
      firstIn: t[0],
      lunchOut: t[1],
      lastOut: t[3],
    });
    expect(extractFourPunches(t)).toEqual({
      firstIn: t[0],
      lunchOut: t[1],
      lunchIn: t[2],
      lastOut: t[3],
    });
  });

  it("calculates 20% advance eligibility for both monthly staff and daily operators", () => {
    // Matches Abadhesh Ray: 26000 / 26 * 17.96 => 17960, 20% => 3592
    const monthly = computeAdvanceEligibility({
      payType: HrPayType.MONTHLY,
      baseSalary: 26000,
      attendanceDays: 17.9597,
    });
    expect(monthly.payableTillCutoff).toBe(17960);
    expect(monthly.eligibleAmount).toBe(3592);

    // Matches Arun Kumar Yadav: 620 * 16 => 9920, 20% => 1984
    const daily = computeAdvanceEligibility({
      payType: HrPayType.DAILY,
      baseSalary: 620,
      attendanceDays: 16,
    });
    expect(daily.payableTillCutoff).toBe(9920);
    expect(daily.eligibleAmount).toBe(1984);
  });

  it("computes full monthly payroll with PF (12% on 50% gross), ESI (0.75%), OT, Advance & Mess", () => {
    const res = computeMonthlyPayroll({
      payType: HrPayType.MONTHLY,
      baseSalary: 20000,
      totalWorkHours: 22 * 12, // 264h = 22 days
      markedDaysCount: 22,
      otHours: 12, // 1 extra shift = Rs 769
      epfApplicable: true,
      esiApplicable: true,
      advanceDeduction: 3000,
      messDeduction: 500,
    });

    expect(res.presentDays).toBe(22);
    expect(res.checkDiff).toBe(0);
    expect(res.grossPayable).toBe(16923);
    expect(res.otSalary).toBe(769);
    expect(res.pfEmployee).toBe(Math.round(16923 * 0.5 * 0.12)); // 1015
    expect(res.esiEmployee).toBe(Math.round(16923 * 0.0075)); // 127
    expect(res.netPayable).toBe(16923 + 769 - 1015 - 127 - 3000 - 500);
  });

  it("classifies categories and countable attendance codes accurately", () => {
    expect(inferHrCategory("W/M", "Winder Man")).toBe(HrCategory.WINDER_MAN);
    expect(inferHrCategory("Female / Helper", "Helper F")).toBe(HrCategory.FEMALE_HELPER);
    expect(inferHrCategory("ELECTRICAL", "Electrician")).toBe(HrCategory.OTHER);
    expect(isCountablePresentCode("A")).toBe(true);
    expect(isCountablePresentCode("B-PM")).toBe(true);
    expect(isCountablePresentCode("OD")).toBe(true);
    expect(isCountablePresentCode("ABIR")).toBe(false);
    expect(isCountablePresentCode("ABNOR")).toBe(false);
  });
});
