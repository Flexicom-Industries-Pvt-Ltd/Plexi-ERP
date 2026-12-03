import { describe, it, expect, vi } from "vitest";
import { exportLoomChangeoverExcel, LoomChangeoverExportOptions } from "../loom-changeover-export";
import { generateLoomChangeoverHtml, PrintLoomChangeoverOptions } from "../print-loom-changeover";
import * as XLSX from "xlsx";

vi.mock("xlsx", async () => {
  const actual = await vi.importActual<any>("xlsx");
  return {
    ...actual,
    writeFile: vi.fn(),
  };
});

describe("Loom Changeover & Breakdown Log-Wise Export & Print Engine", () => {
  const mockChangeoverLogs: LoomChangeoverExportOptions = {
    logs: [
      {
        id: "co_entry_1",
        eventType: "CHANGEOVER",
        source: "READING_SHEET",
        date: "2026-09-27",
        shiftName: "Day Shift",
        loomNumber: 31,
        operatorName: "Ravinder Kumar",
        fromQuality: "Mahal/LPP/W",
        toQuality: "UTCL/LPP/Y/67",
        breakdownReason: "Change Over",
        downtimeMinutes: 45,
        status: "COMPLETED",
        remarks: "Swapped weft bobbins to yellow",
        loggedBy: "Loom Incharge",
        createdAt: new Date().toISOString(),
      },
    ],
    breakdownLogs: [
      {
        id: "bd_entry_1",
        eventType: "CHANGEOVER",
        source: "READING_SHEET",
        date: "2026-09-27",
        shiftName: "Day Shift",
        loomNumber: 31,
        operatorName: "Ravinder Kumar",
        fromQuality: "Mahal/LPP/W",
        toQuality: "UTCL/LPP/Y/67",
        breakdownReason: "Change Over",
        downtimeMinutes: 45,
        status: "COMPLETED",
        remarks: "Swapped weft bobbins to yellow",
        loggedBy: "Loom Incharge",
        createdAt: new Date().toISOString(),
      },
      {
        id: "bd_entry_2",
        eventType: "BREAKDOWN",
        source: "READING_SHEET",
        date: "2026-09-27",
        shiftName: "Day Shift",
        loomNumber: 42,
        operatorName: "Sunil",
        fromQuality: "WOND/LPP/WHT/500/67/S1",
        toQuality: "—",
        breakdownReason: "Power Cut",
        downtimeMinutes: 30,
        status: "LOGGED",
        remarks: "Grid tripped",
        loggedBy: "Loom Incharge",
        createdAt: new Date().toISOString(),
      },
    ],
    kpis: {
      totalLogs: 1,
      breakdownCount: 2,
      totalDowntimeMinutes: 45,
      totalBreakdownMinutes: 75,
      totalDowntimeHours: 1.3,
      avgDowntimeMinutes: 45,
      uniqueLoomsCount: 1,
      factoryTotalLooms: 91,
    },
    filterDate: "2026-09-27",
    filterShift: "All Shifts",
    searchQuery: "",
  };

  it("should export Changeover Logs and Breakdown Logs Excel sheets correctly", async () => {
    await exportLoomChangeoverExcel(mockChangeoverLogs);

    expect(XLSX.writeFile).toHaveBeenCalled();
    const calls = vi.mocked(XLSX.writeFile).mock.calls;
    const lastCall = calls[calls.length - 1];
    const wb = lastCall[0];
    const filename = lastCall[1];

    expect(filename).toContain("Loom_Changeover_Logs_");
    expect(wb.SheetNames).toContain("Changeover Logs");
    expect(wb.SheetNames).toContain("Breakdown Logs");
  });

  it("should generate valid Changeover and Breakdown printable HTML with branding and signoffs", () => {
    const html = generateLoomChangeoverHtml(mockChangeoverLogs as PrintLoomChangeoverOptions);

    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain("Flexicom Industries Pvt. Limited");
    expect(html).toContain("CIRCULAR LOOMS QUALITY CHANGEOVER AUDIT LOG");
    expect(html).toContain("MACHINE BREAKDOWNS & DOWNTIME LOG");
    expect(html).toContain("#31");
    expect(html).toContain("Ravinder Kumar");
    expect(html).toContain("Mahal/LPP/W");
    expect(html).toContain("UTCL/LPP/Y/67");
    expect(html).toContain("Power Cut");
    expect(html).toContain("45m");
    expect(html).toContain("30m");
    expect(html).toContain("Prepared By (Floor Operator)");
    expect(html).toContain("Weaving Supervisor");
    expect(html).toContain("Plant In-Charge");
  });
});
