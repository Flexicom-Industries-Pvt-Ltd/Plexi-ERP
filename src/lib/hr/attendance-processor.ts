import { db } from "@/lib/db";
import { AttendanceStatus } from "@/generated/prisma";
import { getIstDateKey, getIstDayBounds, getIstTimeParts } from "./ist-time";
import { computePresentDayCredit, extractFourPunches } from "./payroll-engine";

export interface ProcessedDailyRecord {
  date: Date;
  employeeCode: string;
  employeeName: string;
  department: string;
  shiftId?: string;
  shiftName: string;
  firstIn?: Date;
  lunchOut?: Date;
  lunchIn?: Date;
  lastOut?: Date;
  workHours: number;
  overtimeHours: number;
  presentDayCredit: number;
  attendanceCode: string;
  status: AttendanceStatus;
  isLate: boolean;
}

export interface ShiftRuleInput {
  id?: string;
  name: string;
  startTime: string;
  endTime: string;
  gracePeriodMinutes?: number;
  halfDayHours?: number;
  fullDayHours?: number;
  isNightShift?: boolean;
}

export interface RawPunchSample {
  employeeCode: string;
  employeeName?: string | null;
  punchTime: Date;
}

const NIGHT_SHIFT_MAX_SPAN_MS = 16 * 60 * 60 * 1000;

function isShiftNight(shift?: ShiftRuleInput): boolean {
  if (!shift) return false;
  if (shift.isNightShift) return true;
  if (shift.name.toUpperCase().includes("NIGHT")) return true;
  const [sh] = shift.startTime.split(":").map(Number);
  const [eh] = shift.endTime.split(":").map(Number);
  return Number.isFinite(sh) && Number.isFinite(eh) && sh > eh;
}

/**
 * Computes attendance metrics for a single IST calendar day from punches spanning
 * [D-1 17:00 IST .. D+1 12:00 IST], pairing cross-midnight Night Shift OUT punches cleanly.
 */
export function computeEmployeeDailySummary(params: {
  targetDateKey: string;
  punches: RawPunchSample[];
  shifts: ShiftRuleInput[];
  meta?: { name: string; department: string };
}): Omit<ProcessedDailyRecord, "date" | "employeeCode"> | null {
  const { targetDateKey, punches, shifts, meta } = params;
  if (punches.length === 0) return null;

  const { istStartUtc, istEndUtc } = getIstDayBounds(targetDateKey);
  const prevDayKey = getIstDateKey(new Date(istStartUtc.getTime() - 60_000));
  const nextDayKey = getIstDateKey(new Date(istEndUtc.getTime() + 60_000));

  const dayShift =
    shifts.find((s) => !isShiftNight(s) && (s.name.toUpperCase().includes("DAY") || s.name.includes("A"))) ||
    shifts.find((s) => !isShiftNight(s)) ||
    shifts[0];
  const nightShift =
    shifts.find((s) => isShiftNight(s)) ||
    shifts.find((s) => s.name.toUpperCase().includes("NIGHT") || s.name.includes("B"));

  const sorted = [...punches].sort((a, b) => a.punchTime.getTime() - b.punchTime.getTime());

  const prevEveningPunches = sorted.filter((p) => {
    const parts = getIstTimeParts(p.punchTime);
    return parts.dateKey === prevDayKey && parts.hours >= 17;
  });
  const currDayPunches = sorted.filter((p) => getIstTimeParts(p.punchTime).dateKey === targetDateKey);
  const nextMorningPunches = sorted.filter((p) => {
    const parts = getIstTimeParts(p.punchTime);
    return parts.dateKey === nextDayKey && parts.hours < 12;
  });

  if (currDayPunches.length === 0) return null;

  // Exclude morning (<12:00 IST) punches that actually close D-1's overnight Night Shift
  const lastPrevEveMs =
    prevEveningPunches.length > 0
      ? prevEveningPunches[prevEveningPunches.length - 1].punchTime.getTime()
      : null;

  const eligibleToday = currDayPunches.filter((p) => {
    if (lastPrevEveMs === null) return true;
    const parts = getIstTimeParts(p.punchTime);
    const diffMs = p.punchTime.getTime() - lastPrevEveMs;
    if (parts.hours < 12 && diffMs > 0 && diffMs <= NIGHT_SHIFT_MAX_SPAN_MS) {
      return false;
    }
    return true;
  });

  if (eligibleToday.length === 0) return null;

  const firstIn = eligibleToday[0].punchTime;
  const firstInIst = getIstTimeParts(firstIn);
  const startedNightShift = firstInIst.hours >= 17;
  const assignedShift = startedNightShift ? nightShift || dayShift : dayShift;

  // Pair overnight pre-noon OUT punches on D+1 when the shift started on D evening
  const shiftPunches = startedNightShift
    ? [
        ...eligibleToday,
        ...nextMorningPunches.filter(
          (p) =>
            p.punchTime.getTime() > firstIn.getTime() &&
            p.punchTime.getTime() - firstIn.getTime() <= NIGHT_SHIFT_MAX_SPAN_MS
        ),
      ]
    : eligibleToday;

  const fourPunches = extractFourPunches(shiftPunches.map((p) => p.punchTime));
  const lastOut = fourPunches.lastOut;

  const gracePeriod = assignedShift?.gracePeriodMinutes ?? 15;
  const halfDayReq = assignedShift?.halfDayHours ?? 4.0;
  const fullDayReq = assignedShift?.fullDayHours ?? 8.0;

  let isLate = false;
  if (assignedShift) {
    const [shiftHour, shiftMin] = assignedShift.startTime.split(":").map(Number);
    const shiftStartMins = shiftHour * 60 + shiftMin;
    let actualInMins = firstInIst.hours * 60 + firstInIst.minutes;
    if (startedNightShift && firstInIst.hours < 12) {
      actualInMins += 24 * 60;
    }
    if (actualInMins > shiftStartMins + gracePeriod) {
      isLate = true;
    }
  }

  let workHours = 0;
  if (firstIn && lastOut) {
    const diffMs = lastOut.getTime() - firstIn.getTime();
    workHours = Math.max(0, parseFloat((diffMs / (1000 * 60 * 60)).toFixed(2)));
  } else if (firstIn) {
    workHours = 4.0;
  }

  const overtimeHours = Math.max(0, parseFloat((workHours - fullDayReq).toFixed(2)));
  const presentDayCredit = computePresentDayCredit(workHours);

  let status: AttendanceStatus = AttendanceStatus.PRESENT;
  if (workHours === 0) {
    status = AttendanceStatus.ABSENT;
  } else if (workHours < halfDayReq && lastOut) {
    status = AttendanceStatus.HALF_DAY;
  } else if (isLate) {
    status = AttendanceStatus.LATE;
  }

  const attendanceCode =
    status === AttendanceStatus.ABSENT
      ? "ABNOR"
      : startedNightShift
      ? "B"
      : "A";

  return {
    employeeName: meta?.name || sorted.find((p) => p.employeeName)?.employeeName || "Unknown",
    department: meta?.department || "GENERAL",
    shiftId: assignedShift?.id,
    shiftName: assignedShift?.name || (startedNightShift ? "NIGHT" : "DAY"),
    firstIn,
    lunchOut: fourPunches.lunchOut,
    lunchIn: fourPunches.lunchIn,
    lastOut,
    workHours,
    overtimeHours,
    presentDayCredit,
    attendanceCode,
    status,
    isLate,
  };
}

type HeadcountRole = "OPERATOR" | "HELPER" | "FITTER" | "SUPERVISOR";

interface HeadcountTally {
  total: number;
  operators: number;
  helpers: number;
  fitters: number;
  supervisorCode?: string;
}

function classifyOperatorRole(designation?: string | null): HeadcountRole {
  const d = (designation || "").toLowerCase();
  if (d.includes("helper")) return "HELPER";
  if (d.includes("fitter") || d.includes("tech") || d.includes("maint")) return "FITTER";
  return "OPERATOR";
}

export class AttendanceProcessor {
  /**
   * Rebuilds ShiftHeadcount rows for an IST calendar day from all persisted DailyAttendance rows.
   */
  static async rebuildHeadcountForDate(targetDate: Date | string): Promise<void> {
    const { dbDate } = getIstDayBounds(targetDate);
    const [records, operators, supervisors] = await Promise.all([
      db.dailyAttendance.findMany({ where: { date: dbDate } }),
      db.operator.findMany({ select: { code: true, designation: true } }),
      db.supervisor.findMany({ select: { code: true } }),
    ]);

    const roleByCode = new Map<string, HeadcountRole>();
    for (const o of operators) {
      if (o.code) roleByCode.set(o.code.trim(), classifyOperatorRole(o.designation));
    }
    for (const s of supervisors) {
      if (s.code) roleByCode.set(s.code.trim(), "SUPERVISOR");
    }

    const tallyByKey = new Map<string, HeadcountTally>();
    for (const rec of records) {
      if (rec.status === AttendanceStatus.ABSENT || rec.status === AttendanceStatus.WEEKLY_OFF) {
        continue;
      }
      const key = `${rec.shiftName || "DAY"}::${(rec.department || "GENERAL").toUpperCase()}`;
      const tally = tallyByKey.get(key) || {
        total: 0,
        operators: 0,
        helpers: 0,
        fitters: 0,
      };
      tally.total += 1;

      const role = roleByCode.get(rec.employeeCode.trim());
      if (role === "OPERATOR") tally.operators += 1;
      else if (role === "FITTER") tally.fitters += 1;
      else if (role === "SUPERVISOR") {
        tally.operators += 1;
        if (!tally.supervisorCode) tally.supervisorCode = rec.employeeCode.trim();
      } else {
        tally.helpers += 1;
      }
      tallyByKey.set(key, tally);
    }

    await db.shiftHeadcount.deleteMany({ where: { date: dbDate } });

    for (const [key, tally] of tallyByKey.entries()) {
      const [shiftName, department] = key.split("::");
      await db.shiftHeadcount.upsert({
        where: {
          date_shiftName_department: { date: dbDate, shiftName, department },
        },
        update: {
          totalReported: tally.total,
          operatorsCount: tally.operators,
          helpersCount: tally.helpers,
          fittersCount: tally.fitters,
          supervisorCode: tally.supervisorCode || null,
          isVerified: true,
        },
        create: {
          date: dbDate,
          shiftName,
          department,
          totalReported: tally.total,
          operatorsCount: tally.operators,
          helpersCount: tally.helpers,
          fittersCount: tally.fitters,
          supervisorCode: tally.supervisorCode || null,
          isVerified: true,
        },
      });
    }
  }

  /**
   * Process and aggregate punches for a specific IST date against dynamic Shifts
   * (with cross-midnight Night Shift pairing and preservation of HR regularizations).
   */
  static async processDate(targetDate: Date | string): Promise<void> {
    const { dbDate, dateKey, istStartUtc, istEndUtc } = getIstDayBounds(targetDate);

    const shifts = await db.shift.findMany({
      where: { isActive: true },
      orderBy: { startTime: "asc" },
    });

    const windowStart = new Date(istStartUtc.getTime() - 7 * 60 * 60 * 1000);
    const windowEnd = new Date(istEndUtc.getTime() + 12 * 60 * 60 * 1000 + 1);

    const [punches, existingRegularized, hrEmployees, operators, supervisors, users] = await Promise.all([
      db.attendancePunch.findMany({
        where: { punchTime: { gte: windowStart, lte: windowEnd } },
        orderBy: { punchTime: "asc" },
      }),
      db.dailyAttendance.findMany({
        where: { date: dbDate, isRegularized: true },
        select: { employeeCode: true },
      }),
      db.hrEmployee.findMany({ select: { employeeCode: true, name: true, department: true } }),
      db.operator.findMany({ select: { code: true, name: true, section: true } }),
      db.supervisor.findMany({ select: { code: true, name: true, department: true } }),
      db.user.findMany({ select: { employeeId: true, name: true } }),
    ]);

    const regularizedCodes = new Set(existingRegularized.map((r) => r.employeeCode.trim()));

    const employeePunchMap = new Map<string, typeof punches>();
    for (const p of punches) {
      const code = p.employeeCode.trim();
      const list = employeePunchMap.get(code) ?? [];
      list.push(p);
      employeePunchMap.set(code, list);
    }

    const employeeMetaMap = new Map<string, { name: string; department: string }>();
    users.forEach((u) => {
      if (u.employeeId) employeeMetaMap.set(u.employeeId.trim(), { name: u.name || u.employeeId, department: "ADMIN" });
    });
    operators.forEach((o) => {
      if (o.code) employeeMetaMap.set(o.code.trim(), { name: o.name, department: o.section || "PRODUCTION" });
    });
    supervisors.forEach((s) => {
      if (s.code) employeeMetaMap.set(s.code.trim(), { name: s.name, department: s.department || "MANAGEMENT" });
    });
    hrEmployees.forEach((e) => {
      if (e.employeeCode) employeeMetaMap.set(e.employeeCode.trim(), { name: e.name, department: e.department || "Floor Staff" });
    });

    for (const [code, empPunches] of employeePunchMap.entries()) {
      if (regularizedCodes.has(code)) {
        continue;
      }

      const meta = employeeMetaMap.get(code) || {
        name: empPunches.find((p) => p.employeeName)?.employeeName || `Staff ${code}`,
        department: "GENERAL",
      };

      const summary = computeEmployeeDailySummary({
        targetDateKey: dateKey,
        punches: empPunches,
        shifts,
        meta,
      });

      if (!summary) {
        continue;
      }

      await db.dailyAttendance.upsert({
        where: {
          date_employeeCode: { date: dbDate, employeeCode: code },
        },
        update: {
          employeeName: summary.employeeName,
          department: summary.department,
          shiftId: summary.shiftId,
          shiftName: summary.shiftName,
          firstIn: summary.firstIn,
          lunchOut: summary.lunchOut,
          lunchIn: summary.lunchIn,
          lastOut: summary.lastOut,
          workHours: summary.workHours,
          overtimeHours: summary.overtimeHours,
          presentDayCredit: summary.presentDayCredit,
          attendanceCode: summary.attendanceCode,
          status: summary.status,
          isLate: summary.isLate,
        },
        create: {
          date: dbDate,
          employeeCode: code,
          employeeName: summary.employeeName,
          department: summary.department,
          shiftId: summary.shiftId,
          shiftName: summary.shiftName,
          firstIn: summary.firstIn,
          lunchOut: summary.lunchOut,
          lunchIn: summary.lunchIn,
          lastOut: summary.lastOut,
          workHours: summary.workHours,
          overtimeHours: summary.overtimeHours,
          presentDayCredit: summary.presentDayCredit,
          attendanceCode: summary.attendanceCode,
          status: summary.status,
          isLate: summary.isLate,
        },
      });
    }

    await AttendanceProcessor.rebuildHeadcountForDate(dateKey);
  }
}
