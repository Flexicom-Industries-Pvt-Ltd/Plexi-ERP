import { HrCategory, HrEmployeeStatus, HrPayType } from "@/generated/prisma";

export const STANDARD_SHIFT_HOURS = 12;
export const MONTHLY_SALARY_DIVISOR = 26;
export const ADVANCE_ELIGIBILITY_RATIO = 0.2;
export const PF_WAGE_BASE_RATIO = 0.5;
export const PF_RATE = 0.12;
export const ESI_EMPLOYEE_RATE = 0.0075;
export const ESI_EMPLOYER_RATE = 0.0325;

export interface HrCategoryMeta {
  key: HrCategory;
  label: string;
  sheetLabel: string;
  defaultPayType: HrPayType;
  defaultRate: number;
  defaultShiftHours: number;
}

export const HR_CATEGORY_META: Record<HrCategory, HrCategoryMeta> = {
  FLOOR_STAFF: {
    key: HrCategory.FLOOR_STAFF,
    label: "Floor Staff",
    sheetLabel: "Floor Staff",
    defaultPayType: HrPayType.MONTHLY,
    defaultRate: 20000,
    defaultShiftHours: 12,
  },
  WINDER_MAN: {
    key: HrCategory.WINDER_MAN,
    label: "Winder Man",
    sheetLabel: "Winder man",
    defaultPayType: HrPayType.DAILY,
    defaultRate: 625,
    defaultShiftHours: 12,
  },
  TRAINEE_WINDER_MAN: {
    key: HrCategory.TRAINEE_WINDER_MAN,
    label: "Trainee Winder Man",
    sheetLabel: "Winder man",
    defaultPayType: HrPayType.DAILY,
    defaultRate: 503,
    defaultShiftHours: 12,
  },
  LOOM_OPERATOR: {
    key: HrCategory.LOOM_OPERATOR,
    label: "Loom Operator",
    sheetLabel: "Male & Female Loom Opt",
    defaultPayType: HrPayType.DAILY,
    defaultRate: 620,
    defaultShiftHours: 12,
  },
  TRAINEE_LOOM_OPERATOR: {
    key: HrCategory.TRAINEE_LOOM_OPERATOR,
    label: "Trainee Loom Operator",
    sheetLabel: "Trainee Loom Opt",
    defaultPayType: HrPayType.DAILY,
    defaultRate: 503,
    defaultShiftHours: 12,
  },
  MALE_HELPER: {
    key: HrCategory.MALE_HELPER,
    label: "Male Helper",
    sheetLabel: "Male Helper",
    defaultPayType: HrPayType.DAILY,
    defaultRate: 503,
    defaultShiftHours: 12,
  },
  FEMALE_HELPER: {
    key: HrCategory.FEMALE_HELPER,
    label: "Female Helper",
    sheetLabel: "Female Helpers",
    defaultPayType: HrPayType.DAILY,
    defaultRate: 503,
    defaultShiftHours: 10,
  },
  OTHER: {
    key: HrCategory.OTHER,
    label: "Other Staff",
    sheetLabel: "Other",
    defaultPayType: HrPayType.MONTHLY,
    defaultRate: 18000,
    defaultShiftHours: 12,
  },
};

export interface FourPunchSlots {
  firstIn?: Date;
  lunchOut?: Date;
  lunchIn?: Date;
  lastOut?: Date;
}

/**
 * Maps ordered shift timestamps into Flexicom's 4 floor-register columns:
 * In Time, Lunch Out, Lunch In, and Out Time.
 */
export function extractFourPunches(sortedTimes: Date[]): FourPunchSlots {
  if (sortedTimes.length === 0) return {};
  if (sortedTimes.length === 1) return { firstIn: sortedTimes[0] };
  if (sortedTimes.length === 2) {
    return { firstIn: sortedTimes[0], lastOut: sortedTimes[1] };
  }
  if (sortedTimes.length === 3) {
    return {
      firstIn: sortedTimes[0],
      lunchOut: sortedTimes[1],
      lastOut: sortedTimes[2],
    };
  }
  return {
    firstIn: sortedTimes[0],
    lunchOut: sortedTimes[1],
    lunchIn: sortedTimes[2],
    lastOut: sortedTimes[sortedTimes.length - 1],
  };
}

/**
 * Computes per-day and per-hour rates using Flexicom's 26-day monthly divisor & 12-hour shift basis.
 */
export function computeCompensationRates(
  payType: HrPayType,
  baseSalary: number
): { pDayRate: number; pHrsRate: number } {
  const safeBase = Number.isFinite(baseSalary) && baseSalary > 0 ? baseSalary : 0;
  const pDayRate =
    payType === HrPayType.MONTHLY ? safeBase / MONTHLY_SALARY_DIVISOR : safeBase;
  const pHrsRate = pDayRate / STANDARD_SHIFT_HOURS;
  return { pDayRate, pHrsRate };
}

/**
 * Computes fractional Present Day credit on the 12-hour shift basis (`workHours / 12`).
 */
export function computePresentDayCredit(workHours: number): number {
  if (!Number.isFinite(workHours) || workHours <= 0) return 0;
  return Number((workHours / STANDARD_SHIFT_HOURS).toFixed(4));
}

/**
 * Computes earned payable salary up to cutoff date and 20% advance eligibility ceiling.
 */
export function computeAdvanceEligibility(params: {
  payType: HrPayType;
  baseSalary: number;
  attendanceDays: number;
}): { payableTillCutoff: number; eligibleAmount: number } {
  const { pDayRate } = computeCompensationRates(params.payType, params.baseSalary);
  const days = Math.max(0, Number.isFinite(params.attendanceDays) ? params.attendanceDays : 0);
  const payableTillCutoff = Math.round(pDayRate * days);
  const eligibleAmount = Math.round(payableTillCutoff * ADVANCE_ELIGIBILITY_RATIO);
  return { payableTillCutoff, eligibleAmount };
}

export interface MonthlyPayrollInput {
  payType: HrPayType;
  baseSalary: number;
  totalWorkHours: number;
  markedDaysCount: number;
  otHours: number;
  holidayPay?: number;
  attendanceIncentive?: number;
  prodAllowance?: number;
  extraIncentive?: number;
  arrear?: number;
  epfApplicable: boolean;
  esiApplicable: boolean;
  pfOverride?: number | null;
  esiOverride?: number | null;
  advanceDeduction?: number;
  messDeduction?: number;
  messDeductionBr?: number;
  otherDeduction?: number;
  amountPaid?: number;
}

export interface MonthlyPayrollResult {
  presentDays: number;
  markedDaysCount: number;
  checkDiff: number;
  pDayRate: number;
  pHrsRate: number;
  otSalary: number;
  grossPayable: number;
  pfEmployee: number;
  esiEmployee: number;
  pfEmployer: number;
  esiEmployer: number;
  netPayable: number;
  paymentDiff: number;
}

/**
 * Computes complete monthly payroll row using verified Combined Sheet formulas.
 */
export function computeMonthlyPayroll(input: MonthlyPayrollInput): MonthlyPayrollResult {
  const { pDayRate, pHrsRate } = computeCompensationRates(input.payType, input.baseSalary);
  const workHours = Math.max(0, input.totalWorkHours || 0);
  const presentDays = Number((workHours / STANDARD_SHIFT_HOURS).toFixed(4));
  const markedDaysCount = Math.max(0, input.markedDaysCount || 0);
  const checkDiff = Number((markedDaysCount - presentDays).toFixed(4));

  const holidayPay = input.holidayPay || 0;
  const attendanceIncentive = input.attendanceIncentive || 0;
  const prodAllowance = input.prodAllowance || 0;
  const extraIncentive = input.extraIncentive || 0;
  const arrear = input.arrear || 0;

  const baseWageEarned = Math.round(workHours * pHrsRate);
  const grossPayable = Math.round(
    baseWageEarned + attendanceIncentive + prodAllowance + holidayPay
  );
  const otSalary = Math.round(Math.max(0, input.otHours || 0) * pHrsRate);

  const pfEmployee =
    input.pfOverride !== undefined && input.pfOverride !== null
      ? Math.round(input.pfOverride)
      : input.epfApplicable
      ? Math.round(grossPayable * PF_WAGE_BASE_RATIO * PF_RATE)
      : 0;

  const esiEmployee =
    input.esiOverride !== undefined && input.esiOverride !== null
      ? Math.round(input.esiOverride)
      : input.esiApplicable
      ? Math.round(grossPayable * ESI_EMPLOYEE_RATE)
      : 0;

  const pfEmployer = input.epfApplicable
    ? Math.round(grossPayable * PF_WAGE_BASE_RATIO * PF_RATE)
    : 0;
  const esiEmployer = input.esiApplicable
    ? Math.round(grossPayable * ESI_EMPLOYER_RATE)
    : 0;

  const advanceDeduction = input.advanceDeduction || 0;
  const messDeduction = input.messDeduction || 0;
  const messDeductionBr = input.messDeductionBr || 0;
  const otherDeduction = input.otherDeduction || 0;

  const netPayable = Math.round(
    grossPayable +
      otSalary +
      extraIncentive +
      arrear -
      pfEmployee -
      esiEmployee -
      advanceDeduction -
      messDeduction -
      messDeductionBr -
      otherDeduction
  );

  const amountPaid = input.amountPaid || 0;
  const paymentDiff = Math.round(netPayable - amountPaid);

  return {
    presentDays,
    markedDaysCount,
    checkDiff,
    pDayRate: Number(pDayRate.toFixed(2)),
    pHrsRate: Number(pHrsRate.toFixed(2)),
    otSalary,
    grossPayable,
    pfEmployee,
    esiEmployee,
    pfEmployer,
    esiEmployer,
    netPayable,
    paymentDiff,
  };
}

/**
 * Classifies Flexicom department + designation into canonical HrCategory enum.
 */
export function inferHrCategory(department?: string | null, designation?: string | null): HrCategory {
  const dept = (department || "").toLowerCase();
  const desig = (designation || "").toLowerCase();

  if (desig.includes("trainee") && (desig.includes("winder") || dept.includes("w/m") || dept.includes("wm"))) {
    return HrCategory.TRAINEE_WINDER_MAN;
  }
  if (desig.includes("winder") || dept.includes("w/m") || dept === "wm") {
    return HrCategory.WINDER_MAN;
  }
  if (
    (desig.includes("trainee") || desig.includes("tr") || dept.includes("/tr/")) &&
    (desig.includes("loom") || dept.includes("loom"))
  ) {
    return HrCategory.TRAINEE_LOOM_OPERATOR;
  }
  if (desig.includes("loom") && !desig.includes("supervisor") && !desig.includes("fitter")) {
    return HrCategory.LOOM_OPERATOR;
  }
  if (dept.includes("female") && dept.includes("helper")) {
    return HrCategory.FEMALE_HELPER;
  }
  if (desig.includes("helper f") || desig === "helper f") {
    return HrCategory.FEMALE_HELPER;
  }
  if (dept.includes("helper") || (desig.includes("helper") && !desig.includes("store"))) {
    return HrCategory.MALE_HELPER;
  }
  if (
    dept.includes("electrical") ||
    dept.includes("store") ||
    dept.includes("fabricator") ||
    dept.includes("security") ||
    dept.includes("driver") ||
    dept.includes("office")
  ) {
    return HrCategory.OTHER;
  }
  return HrCategory.FLOOR_STAFF;
}

export function normalizeHrStatus(rawStatus?: string | null): HrEmployeeStatus {
  const s = (rawStatus || "").trim().toUpperCase();
  if (s === "LEFT") return HrEmployeeStatus.LEFT;
  if (s === "LEAVE" || s === "ON_LEAVE") return HrEmployeeStatus.ON_LEAVE;
  return HrEmployeeStatus.ACTIVE;
}

/**
 * Counts a day's attendance code toward `No Of Days Present` (`A`, `B`, `PH`, `OD`, `A-PM`, `B-PM`).
 */
export function isCountablePresentCode(code?: string | null): boolean {
  const c = (code || "").trim().toUpperCase();
  return c === "A" || c === "B" || c === "PH" || c === "OD" || c === "A-PM" || c === "B-PM";
}

/**
 * Formats YYYY-MM string (defaults to current IST month).
 */
export function getIstMonthKey(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
  })
    .format(date)
    .slice(0, 7);
}
