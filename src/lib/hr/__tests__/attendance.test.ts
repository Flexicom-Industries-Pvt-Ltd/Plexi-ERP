import { describe, it, expect } from "vitest";
import { normalizePunchDirection, parseTimeWatchTimestamp } from "../timewatch-client";
import { computeEmployeeDailySummary } from "../attendance-processor";
import { getIstDateKey, getIstDayBounds, getIstTimeParts } from "../ist-time";
import {
  generateDailyAttendanceExcel,
  generatePunchLogsExcel,
  generateAttendanceSampleTemplate,
} from "../attendance-export";
import { AttendanceImportService } from "../attendance-import";
import * as XLSX from "xlsx";

describe("TimeWatch & Attendance Unit Tests", () => {
  describe("parseTimeWatchTimestamp", () => {
    it("should parse standard ISO string", () => {
      const dt = parseTimeWatchTimestamp("2026-10-30T08:15:00");
      expect(dt.getFullYear()).toBe(2026);
      expect(dt.getMonth()).toBe(9); // 0-indexed month
      expect(dt.getDate()).toBe(30);
    });

    it("should parse space-delimited datetime format (YYYY-MM-DD HH:mm:ss)", () => {
      const dt = parseTimeWatchTimestamp("2026-10-30 08:30:00");
      expect(dt.getFullYear()).toBe(2026);
      expect(dt.getMonth()).toBe(9);
      expect(dt.getDate()).toBe(30);
    });

    it("should handle ISO string with timezone offset", () => {
      const dt = parseTimeWatchTimestamp("2026-10-30T08:00:00+05:30");
      expect(dt.getTime()).not.toBeNaN();
    });

    it("should return invalid date for unparseable input", () => {
      const dt = parseTimeWatchTimestamp("invalid-datetime");
      expect(isNaN(dt.getTime())).toBe(true);
    });
  });

  describe("Attendance Export Helpers", () => {
    it("should generate a valid Daily Attendance Excel buffer", () => {
      const mockRecords = [
        {
          employeeCode: "369839",
          employeeName: "Ramesh Sharma",
          department: "LOOM",
          shiftName: "DAY",
          firstIn: "08:02 AM",
          lastOut: "08:05 PM",
          workHours: 12.05,
          overtimeHours: 0.05,
          status: "PRESENT",
          isLate: false,
        },
      ];

      const buffer = generateDailyAttendanceExcel(mockRecords, "2026-10-30");
      expect(buffer).toBeDefined();
      expect(Buffer.isBuffer(buffer)).toBe(true);

      const wb = XLSX.read(buffer, { type: "buffer" });
      expect(wb.SheetNames).toContain("Daily Attendance");
    });

    it("should generate a valid Punch Logs Excel buffer", () => {
      const mockPunches = [
        {
          id: "punch-1",
          employeeCode: "F100523",
          employeeName: "Ajitesh Singh",
          punchTime: "2026-10-30 08:00:00",
          direction: "IN",
          verifyMode: "Finger",
          deviceName: "IKOLAHA GATE",
          source: "API_REALTIME",
        },
      ];

      const buffer = generatePunchLogsExcel(mockPunches, "Today");
      expect(buffer).toBeDefined();
      expect(Buffer.isBuffer(buffer)).toBe(true);

      const wb = XLSX.read(buffer, { type: "buffer" });
      expect(wb.SheetNames).toContain("Raw Punches");
    });

    it("should generate a valid Sample Template with instructional headers", () => {
      const buffer = generateAttendanceSampleTemplate();
      expect(buffer).toBeDefined();
      const wb = XLSX.read(buffer, { type: "buffer" });
      expect(wb.SheetNames).toContain("Attendance_Import");
      expect(wb.SheetNames).toContain("Instructions");
    });
  });

  describe("Attendance Import Service", () => {
    it("should parse and validate an Excel buffer with valid punches", () => {
      const rows = [
        {
          "Employee Code": "EMP-001",
          "Employee Name": "Test Operator",
          "Punch Date & Time": "2026-10-30 08:05:00",
          "Direction (IN / OUT)": "IN",
          "Device Name": "IKOLAHA GATE",
        },
        {
          "Employee Code": "EMP-001",
          "Employee Name": "Test Operator",
          "Punch Date & Time": "2026-10-30 20:05:00",
          "Direction (IN / OUT)": "OUT",
          "Device Name": "IKOLAHA GATE",
        },
      ];

      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.json_to_sheet(rows);
      XLSX.utils.book_append_sheet(wb, ws, "Sheet1");
      const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });

      const parsed = AttendanceImportService.parseFile(buffer);
      expect(parsed.validation.totalRows).toBe(2);
      expect(parsed.validation.validRows).toBe(2);
      expect(parsed.validation.errorRows).toBe(0);
      expect(parsed.records.length).toBe(2);
      expect(parsed.records[0].direction).toBe("IN");
      expect(parsed.records[1].direction).toBe("OUT");
    });

    it("should report errors when mandatory fields are missing or invalid", () => {
      const rows = [
        {
          "Employee Code": "", // missing
          "Punch Date & Time": "2026-10-30 08:05:00",
          "Direction (IN / OUT)": "IN",
        },
        {
          "Employee Code": "EMP-002",
          "Punch Date & Time": "invalid-datetime",
          "Direction (IN / OUT)": "IN",
        },
      ];

      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.json_to_sheet(rows);
      XLSX.utils.book_append_sheet(wb, ws, "Sheet1");
      const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });

      const parsed = AttendanceImportService.parseFile(buffer);
      expect(parsed.validation.totalRows).toBe(2);
      expect(parsed.validation.errorRows).toBe(2);
      expect(parsed.validation.errors.length).toBe(2);
    });
  });

  describe("IST Timezone & TimeWatch Format Hardening", () => {
    it("parses timezone-less ISO strings and Indian DD/MM/YYYY iAS strings deterministically as IST (+05:30)", () => {
      const isoNoTz = parseTimeWatchTimestamp("2026-12-07T09:29:00");
      expect(isoNoTz.toISOString()).toBe("2026-12-07T03:59:00.000Z");

      const iasFormat = parseTimeWatchTimestamp("07/12/2026 09:29:00");
      expect(iasFormat.toISOString()).toBe("2026-12-07T03:59:00.000Z");

      const sqlFormat = parseTimeWatchTimestamp("2026-12-07 04:30:00");
      expect(sqlFormat.toISOString()).toBe("2026-12-06T23:00:00.000Z");
      expect(getIstDateKey(sqlFormat)).toBe("2026-12-07");

      const parts = getIstTimeParts(sqlFormat);
      expect(parts.hours).toBe(4);
      expect(parts.minutes).toBe(30);
    });

    it("computes canonical @db.Date key and IST UTC boundaries", () => {
      const bounds = getIstDayBounds("2026-12-07");
      expect(bounds.dateKey).toBe("2026-12-07");
      expect(bounds.dbDate.toISOString()).toBe("2026-12-07T00:00:00.000Z");
      expect(bounds.istStartUtc.toISOString()).toBe("2026-12-06T18:30:00.000Z");
      expect(bounds.istEndUtc.toISOString()).toBe("2026-12-07T18:29:59.999Z");
    });

    it("normalizes TimeWatch iDMS (0/1) and iAS (I/O) punch directions", () => {
      expect(normalizePunchDirection("0")).toBe("IN");
      expect(normalizePunchDirection("I")).toBe("IN");
      expect(normalizePunchDirection("in")).toBe("IN");
      expect(normalizePunchDirection("1")).toBe("OUT");
      expect(normalizePunchDirection("O")).toBe("OUT");
      expect(normalizePunchDirection("out")).toBe("OUT");
      expect(normalizePunchDirection("unknown")).toBe("AUTO");
    });
  });

  describe("Cross-Midnight Night Shift Pairing", () => {
    const shifts = [
      { id: "day", name: "DAY", startTime: "08:00", endTime: "20:00", gracePeriodMinutes: 15, halfDayHours: 4, fullDayHours: 8, isNightShift: false },
      { id: "night", name: "NIGHT", startTime: "20:00", endTime: "08:00", gracePeriodMinutes: 15, halfDayHours: 4, fullDayHours: 8, isNightShift: true },
    ];

    it("pairs evening IN with next-morning OUT into a single Night Shift record and excludes duplicate morning entry on next day", () => {
      const punches = [
        { employeeCode: "900", employeeName: "Night Op", punchTime: parseTimeWatchTimestamp("2026-12-08T19:55:00") },
        { employeeCode: "900", employeeName: "Night Op", punchTime: parseTimeWatchTimestamp("2026-12-09T08:05:00") },
      ];

      const dec8 = computeEmployeeDailySummary({
        targetDateKey: "2026-12-08",
        punches,
        shifts,
        meta: { name: "Night Op", department: "LOOM" },
      });

      expect(dec8).not.toBeNull();
      expect(dec8!.shiftName).toBe("NIGHT");
      expect(dec8!.workHours).toBe(12.17);
      expect(dec8!.overtimeHours).toBe(4.17);
      expect(dec8!.status).toBe("PRESENT");
      expect(dec8!.isLate).toBe(false);

      // Next morning 08:05 OUT punch must NOT create a bogus Dec 9 shift
      const dec9 = computeEmployeeDailySummary({
        targetDateKey: "2026-12-09",
        punches,
        shifts,
        meta: { name: "Night Op", department: "LOOM" },
      });
      expect(dec9).toBeNull();
    });

    it("marks late night arrival properly while keeping day-shift punches independent", () => {
      const punches = [
        { employeeCode: "901", employeeName: "Late Night", punchTime: parseTimeWatchTimestamp("2026-12-08T20:25:00") },
        { employeeCode: "901", employeeName: "Late Night", punchTime: parseTimeWatchTimestamp("2026-12-09T07:55:00") },
      ];

      const dec8 = computeEmployeeDailySummary({
        targetDateKey: "2026-12-08",
        punches,
        shifts,
      });

      expect(dec8!.shiftName).toBe("NIGHT");
      expect(dec8!.isLate).toBe(true);
      expect(dec8!.status).toBe("LATE");
      expect(dec8!.workHours).toBe(11.5);
    });
  });
});

