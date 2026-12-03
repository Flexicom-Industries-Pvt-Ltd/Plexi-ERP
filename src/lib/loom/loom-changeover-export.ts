import type { LoomChangeoverLogItem } from "@/app/api/production/loom/changeover/route";

export interface LoomChangeoverExportOptions {
  logs: LoomChangeoverLogItem[];
  breakdownLogs?: LoomChangeoverLogItem[];
  kpis?: {
    totalLogs: number;
    breakdownCount?: number;
    totalDowntimeMinutes: number;
    totalBreakdownMinutes?: number;
    totalDowntimeHours: number;
    avgDowntimeMinutes: number;
    uniqueLoomsCount: number;
    scheduledCount?: number;
    factoryTotalLooms: number;
  };
  filterDate?: string;
  filterShift?: string;
  searchQuery?: string;
}

export async function exportLoomChangeoverExcel(options: LoomChangeoverExportOptions): Promise<void> {
  const XLSX = await import("xlsx");
  const { logs, breakdownLogs = [], filterDate, filterShift, searchQuery } = options;
  const wb = XLSX.utils.book_new();
  const genTimestamp = new Date().toLocaleString();
  const emptyRow: any[] = [];

  // Sheet 1: Completed Quality Changeover Event Logs
  const logHeader = [
    "Log #",
    "Date",
    "Shift",
    "Loom #",
    "Operator",
    "From Quality (Current)",
    "To Quality (Target)",
    "C/O Time (Mins)",
    "Status",
    "Source",
    "Logged By",
    "Remarks / Notes",
  ];

  const logRows = logs.map((item, idx) => [
    idx + 1,
    item.date,
    item.shiftName,
    `Loom #${item.loomNumber}`,
    item.operatorName || "—",
    item.fromQuality,
    item.toQuality,
    item.downtimeMinutes > 0 ? item.downtimeMinutes : 0,
    item.status,
    "2-Hr Reading Sheet",
    item.loggedBy,
    item.remarks || "—",
  ]);

  const totalDowntime = logs.reduce((sum, l) => sum + (l.downtimeMinutes || 0), 0);
  const avgDowntime = logs.length > 0 ? Math.round((totalDowntime / logs.length) * 10) / 10 : 0;

  const sheet1Data = [
    ["FLEXICOM INDUSTRIES PVT. LTD. - CIRCULAR LOOMS CHANGEOVER LOG REPORT"],
    ["SIDCO INDUSTRIAL ESTATE, PHASE-II, KATHUA (J&K) 184143"],
    [
      `Generated: ${genTimestamp}`,
      `Filter Date: ${filterDate || "All Dates"}`,
      `Shift: ${filterShift || "All Shifts"}`,
      `Search: ${searchQuery || "None"}`,
      `Total Changeover Records: ${logs.length}`,
      `Total C/O Time: ${totalDowntime} Mins (${Math.round((totalDowntime / 60) * 10) / 10} Hrs)`,
      `Avg C/O Time: ${avgDowntime} Mins`,
    ],
    emptyRow,
    logHeader,
    ...logRows,
    emptyRow,
    [
      "TOTAL SUMMARY",
      "",
      "",
      "",
      "",
      "",
      "",
      totalDowntime,
      "",
      "",
      "",
      `Total Changeovers: ${logs.length} | Avg Time: ${avgDowntime} mins`,
    ],
  ];

  const ws1 = XLSX.utils.aoa_to_sheet(sheet1Data);
  ws1["!cols"] = [
    { wch: 8 },
    { wch: 14 },
    { wch: 14 },
    { wch: 12 },
    { wch: 20 },
    { wch: 26 },
    { wch: 26 },
    { wch: 16 },
    { wch: 14 },
    { wch: 20 },
    { wch: 20 },
    { wch: 35 },
  ];
  XLSX.utils.book_append_sheet(wb, ws1, "Changeover Logs");

  // Sheet 2: Machine Breakdown & Downtime Logs
  const bdHeader = [
    "#",
    "Date",
    "Shift",
    "Loom #",
    "Operator",
    "Running Quality",
    "Breakdown Reason",
    "Breakdown Time (Mins)",
    "Remarks",
  ];
  const totalBdMins = breakdownLogs.reduce((sum, b) => sum + (b.downtimeMinutes || 0), 0);
  const bdRows = breakdownLogs.map((b, idx) => [
    idx + 1,
    b.date,
    b.shiftName,
    `Loom #${b.loomNumber}`,
    b.operatorName || "—",
    b.fromQuality,
    b.breakdownReason || "Breakdown",
    b.downtimeMinutes > 0 ? b.downtimeMinutes : 0,
    b.remarks || "—",
  ]);
  const ws2 = XLSX.utils.aoa_to_sheet([
    ["FLEXICOM INDUSTRIES PVT. LTD. - LOOM BREAKDOWN & DOWNTIME LOG"],
    [`Date: ${filterDate || "All Dates"}`, `Shift: ${filterShift || "All Shifts"}`, `Total Breakdown Time: ${totalBdMins} Mins`],
    emptyRow,
    bdHeader,
    ...bdRows,
    emptyRow,
    ["TOTAL", "", "", "", "", "", "", totalBdMins, `Events: ${breakdownLogs.length}`],
  ]);
  ws2["!cols"] = [
    { wch: 8 },
    { wch: 14 },
    { wch: 14 },
    { wch: 12 },
    { wch: 20 },
    { wch: 26 },
    { wch: 24 },
    { wch: 20 },
    { wch: 35 },
  ];
  XLSX.utils.book_append_sheet(wb, ws2, "Breakdown Logs");

  const fileName = `Loom_Changeover_Logs_${(filterDate || new Date().toISOString().slice(0, 10)).replace(/-/g, "")}.xlsx`;
  XLSX.writeFile(wb, fileName);
}
