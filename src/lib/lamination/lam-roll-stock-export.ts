import { LamRollStockItem, LamRollStockSummary } from "./lam-roll-stock-types";

export interface LamRollStockExportOptions {
  rolls: LamRollStockItem[];
  summary: LamRollStockSummary;
  filterLabel?: string;
}

export async function exportLamRollStockExcel(options: LamRollStockExportOptions): Promise<void> {
  const XLSX = await import("xlsx");
  const { rolls, summary, filterLabel = "All Laminated Stock" } = options;
  const wb = XLSX.utils.book_new();
  const emptyRow: any[] = [];

  // Sheet 1: Roll-Wise Lam Roll Stock
  const headerInfo = [
    ["FLEXICOM INDUSTRIES PVT LTD - LAMINATION ROLL STOCK (LAM ROLL STOCK)"],
    [`Filter Scope: ${filterLabel}`, `Generated At: ${new Date().toLocaleString("en-IN")}`],
    [
      `Total Rolls: ${summary.totalRolls}`,
      `Output Length: ${summary.totalOutputMeters.toLocaleString()} m`,
      `Output Net Wt: ${summary.totalOutputWeightKg.toFixed(2)} kg`,
      `Weight Diff: ${summary.totalWeightDiffKg > 0 ? `+${summary.totalWeightDiffKg.toFixed(2)}` : summary.totalWeightDiffKg.toFixed(2)} kg`,
    ],
    emptyRow,
  ];

  const rollHeaders = [
    "S.No.",
    "ROLL NUMBER",
    "QUALITY",
    "WIDTH / SIZE",
    "LOOM NO.",
    "INPUT MTR",
    "INPUT WT (KG)",
    "OUTPUT MTR",
    "OUTPUT WT (KG)",
    "WEIGHT DIFF (KG)",
    "AVG OUT (G/M)",
    "COATING (G/M)",
    "PROD DATE",
    "SHIFT",
    "OPERATOR",
    "STATUS",
    "REMARKS",
  ];

  const rollRows = rolls.map((r, idx) => [
    idx + 1,
    r.rollNumber || "—",
    r.quality || "—",
    r.size || "—",
    r.loomNumber ? `Loom #${r.loomNumber}` : "—",
    r.rollMeter ?? 0,
    r.netWeightBefore ?? 0,
    r.productionMeter ?? 0,
    r.netWeightAfter ?? 0,
    r.weightDiffKg ?? 0,
    r.avgWeightAfter ?? 0,
    r.coating ?? 0,
    r.date || "—",
    r.shiftName || "—",
    r.operatorName || "—",
    r.status || "DRAFT",
    r.remarks || "—",
  ]);

  const totalRow = [
    "TOTAL",
    `${summary.totalRolls} ROLLS`,
    "—",
    "—",
    "—",
    summary.totalInputMeters,
    summary.totalInputWeightKg,
    summary.totalOutputMeters,
    summary.totalOutputWeightKg,
    summary.totalWeightDiffKg,
    summary.averageWeightOutPerMeter,
    summary.avgCoating,
    "—",
    "—",
    "—",
    "—",
    "—",
  ];

  const wsRolls = XLSX.utils.aoa_to_sheet([...headerInfo, rollHeaders, ...rollRows, emptyRow, totalRow]);
  wsRolls["!cols"] = [
    { wch: 8 },
    { wch: 18 },
    { wch: 24 },
    { wch: 12 },
    { wch: 12 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 16 },
    { wch: 16 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 18 },
    { wch: 12 },
    { wch: 22 },
  ];
  XLSX.utils.book_append_sheet(wb, wsRolls, "Lam Roll Stock");

  // Sheet 2: Quality-Wise Stock Summary
  const qualityHeaders = [
    "S.No.",
    "QUALITY",
    "ROLLS COUNT",
    "INPUT METERS (M)",
    "INPUT WT (KG)",
    "OUTPUT METERS (M)",
    "OUTPUT WT (KG)",
    "WEIGHT DIFF (KG)",
    "AVG OUT (G/M)",
    "AVG COATING (G/M)",
    "% OF WEIGHT",
  ];

  const qualityRows = summary.qualityBreakdown.map((q, idx) => [
    idx + 1,
    q.quality,
    q.rollsCount,
    q.totalInputMeters,
    q.totalInputWeightKg,
    q.totalOutputMeters,
    q.totalOutputWeightKg,
    q.totalWeightDiffKg,
    q.avgWeightOutPerMeter,
    q.avgCoating,
    `${q.percentageByWeight.toFixed(1)}%`,
  ]);

  const qualityTotalRow = [
    "TOTAL",
    `${summary.uniqueQualitiesCount} QUALITIES`,
    summary.totalRolls,
    summary.totalInputMeters,
    summary.totalInputWeightKg,
    summary.totalOutputMeters,
    summary.totalOutputWeightKg,
    summary.totalWeightDiffKg,
    summary.averageWeightOutPerMeter,
    summary.avgCoating,
    "100.0%",
  ];

  const wsQuality = XLSX.utils.aoa_to_sheet([
    ["QUALITY-WISE LAMINATED ROLL STOCK SUMMARY"],
    [`Generated: ${new Date().toLocaleString("en-IN")}`],
    emptyRow,
    qualityHeaders,
    ...qualityRows,
    emptyRow,
    qualityTotalRow,
  ]);
  wsQuality["!cols"] = [
    { wch: 8 },
    { wch: 28 },
    { wch: 14 },
    { wch: 18 },
    { wch: 16 },
    { wch: 18 },
    { wch: 16 },
    { wch: 16 },
    { wch: 14 },
    { wch: 16 },
    { wch: 14 },
  ];
  XLSX.utils.book_append_sheet(wb, wsQuality, "Quality Summary");

  const safeDate = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `Lam_Roll_Stock_${safeDate}.xlsx`);
}
