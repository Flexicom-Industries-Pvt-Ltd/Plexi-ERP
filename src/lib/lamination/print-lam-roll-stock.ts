/**
 * Flexicom Central ERP - Lam Roll Stock Printable Sheet Engine
 * A4 Landscape report with Quality-Wise & Roll-Wise breakdown.
 */

import { LamRollStockItem, LamRollStockSummary } from "./lam-roll-stock-types";

export interface PrintLamRollStockOptions {
  rolls: LamRollStockItem[];
  summary: LamRollStockSummary;
  filterLabel?: string;
}

function fmtSigned(val: number, decimals = 1): string {
  const fixed = val.toFixed(decimals);
  return val > 0 ? `+${fixed}` : fixed;
}

export function generateLamRollStockHtml(options: PrintLamRollStockOptions): string {
  const { rolls, summary, filterLabel = "All Laminated Floor Stock" } = options;
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const genTimestamp = new Date().toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });

  const docDate = new Date().toISOString().slice(0, 10).replace(/[^a-zA-Z0-9]/g, "");
  const docRef = `LAM-STK-${docDate}`;

  const qualitySummaryRows = summary.qualityBreakdown
    .map(
      (q, idx) => `
    <tr style="${idx % 2 === 1 ? "background-color: #f8fafc;" : "background-color: #ffffff;"}">
      <td style="text-align: center; font-weight: 700; font-size: 8pt; color: #334155; padding: 4px 6px;">${idx + 1}</td>
      <td style="font-size: 8pt; font-weight: 800; color: #0f172a; padding: 4px 6px;">${q.quality}</td>
      <td style="text-align: center; font-family: monospace; font-size: 8pt; font-weight: 800; color: #0f172a; padding: 4px 6px;">${q.rollsCount}</td>
      <td style="text-align: right; font-family: monospace; font-size: 8pt; color: #475569; padding: 4px 6px;">${q.totalInputWeightKg.toFixed(1)}</td>
      <td style="text-align: right; font-family: monospace; font-size: 8pt; font-weight: 700; color: #0284c7; padding: 4px 6px;">${q.totalOutputMeters.toLocaleString()}</td>
      <td style="text-align: right; font-family: monospace; font-size: 8pt; font-weight: 800; color: #0f172a; background: #f0f9ff; padding: 4px 6px;">${q.totalOutputWeightKg.toFixed(1)}</td>
      <td style="text-align: right; font-family: monospace; font-size: 8pt; font-weight: 800; color: ${q.totalWeightDiffKg >= 0 ? "#0f766e" : "#b45309"}; padding: 4px 6px;">${fmtSigned(q.totalWeightDiffKg)}</td>
      <td style="text-align: right; font-family: monospace; font-size: 8pt; font-weight: 700; color: #7c3aed; padding: 4px 6px;">${q.avgWeightOutPerMeter.toFixed(1)}</td>
      <td style="text-align: right; font-family: monospace; font-size: 8pt; font-weight: 800; color: #15803d; background: #f0fdf4; padding: 4px 6px;">${q.avgCoating.toFixed(1)}</td>
      <td style="text-align: center; font-family: monospace; font-size: 8pt; font-weight: 700; color: #0369a1; padding: 4px 6px;">${q.percentageByWeight.toFixed(1)}%</td>
    </tr>
  `
    )
    .join("");

  const detailedRollRows = rolls
    .map(
      (r, idx) => `
    <tr style="${idx % 2 === 1 ? "background-color: #f8fafc;" : "background-color: #ffffff;"}">
      <td style="text-align: center; font-weight: 700; font-size: 7.5pt; color: #475569; padding: 3px 5px;">${idx + 1}</td>
      <td style="text-align: center; font-family: monospace; font-size: 8pt; font-weight: 800; color: #0f172a; background: #f8fafc; padding: 3px 5px;">
        ${r.rollNumber || "—"}
      </td>
      <td style="font-size: 7.5pt; font-weight: 700; color: #0f172a; max-width: 140px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; padding: 3px 5px;">
        ${r.quality || "—"}
      </td>
      <td style="text-align: center; font-family: monospace; font-size: 7.5pt; color: #334155; padding: 3px 5px;">
        ${r.size || "—"}
      </td>
      <td style="text-align: center; font-family: monospace; font-size: 8pt; font-weight: 800; color: #0284c7; padding: 3px 5px;">
        ${r.loomNumber ? `#${r.loomNumber}` : "—"}
      </td>
      <td style="text-align: right; font-family: monospace; font-size: 7.5pt; color: #475569; padding: 3px 5px;">
        ${r.netWeightBefore > 0 ? r.netWeightBefore.toFixed(1) : "—"}
      </td>
      <td style="text-align: right; font-family: monospace; font-size: 8pt; font-weight: 800; color: #0284c7; background: #f0f9ff; padding: 3px 5px;">
        ${r.productionMeter > 0 ? r.productionMeter.toLocaleString() : "—"}
      </td>
      <td style="text-align: right; font-family: monospace; font-size: 8pt; font-weight: 800; color: #0f172a; padding: 3px 5px;">
        ${r.netWeightAfter > 0 ? r.netWeightAfter.toFixed(1) : "—"}
      </td>
      <td style="text-align: right; font-family: monospace; font-size: 8pt; font-weight: 800; color: ${r.weightDiffKg >= 0 ? "#0f766e" : "#b45309"}; background: #f0fdfa; padding: 3px 5px;">
        ${r.netWeightAfter > 0 || r.netWeightBefore > 0 ? fmtSigned(r.weightDiffKg) : "—"}
      </td>
      <td style="text-align: right; font-family: monospace; font-size: 7.5pt; font-weight: 700; color: #0369a1; padding: 3px 5px;">
        ${r.avgWeightAfter > 0 ? r.avgWeightAfter.toFixed(1) : "—"}
      </td>
      <td style="text-align: right; font-family: monospace; font-size: 8pt; font-weight: 800; color: #15803d; background: #f0fdf4; padding: 3px 5px;">
        ${r.coating !== 0 ? r.coating.toFixed(1) : "—"}
      </td>
      <td style="text-align: center; font-family: monospace; font-size: 7.5pt; color: #334155; padding: 3px 5px;">
        ${r.date || "—"}
      </td>
      <td style="text-align: center; font-size: 7.5pt; color: #475569; padding: 3px 5px;">
        ${r.shiftName || "—"}
      </td>
      <td style="font-size: 7pt; color: #475569; max-width: 90px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; padding: 3px 5px;">
        ${r.operatorName || "—"}
      </td>
    </tr>
  `
    )
    .join("");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Lam Roll Stock Report - ${docRef}</title>
  <style>
    @page {
      size: A4 landscape;
      margin: 8mm 8mm 8mm 8mm;
    }
    *, *::before, *::after {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      font-size: 8pt;
      line-height: 1.25;
      color: #0f172a;
      background: #ffffff;
      padding: 4px;
    }
    .sheet-wrapper { max-width: 100%; margin: 0 auto; }
    .header-box {
      display: flex;
      align-items: center;
      justify-content: space-between;
      border-bottom: 2px solid #0f172a;
      padding-bottom: 5px;
      margin-bottom: 7px;
    }
    .logo-container { display: flex; align-items: center; gap: 10px; }
    .logo-img { height: 34px; width: auto; object-fit: contain; }
    .company-title { font-size: 13pt; font-weight: 900; text-transform: uppercase; letter-spacing: 0.4px; }
    .sheet-title { font-size: 9pt; font-weight: 800; color: #0284c7; text-transform: uppercase; }
    .doc-meta { text-align: right; font-size: 7pt; color: #334155; }
    .kpi-row {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 6px;
      margin-bottom: 8px;
    }
    .kpi-card {
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      padding: 5px 8px;
      background: #f8fafc;
    }
    .kpi-label { font-size: 6.5pt; font-weight: 800; color: #64748b; text-transform: uppercase; }
    .kpi-value { font-size: 12pt; font-weight: 900; font-family: monospace; color: #0f172a; margin-top: 1px; }
    .kpi-sub { font-size: 6.5pt; color: #475569; }
    .section-title {
      font-size: 8pt;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      color: #0f172a;
      background: #f1f5f9;
      padding: 4px 8px;
      border-left: 3px solid #0284c7;
      margin: 8px 0 4px 0;
    }
    table.data-table { width: 100%; border-collapse: collapse; margin-bottom: 8px; }
    table.data-table th, table.data-table td { border: 1px solid #cbd5e1; }
    table.data-table thead th {
      background-color: #e2e8f0 !important;
      color: #000000 !important;
      font-size: 7pt;
      font-weight: 900;
      text-transform: uppercase;
      padding: 4px 4px;
      border: 1.5px solid #0f172a !important;
    }
    table.data-table tfoot td {
      background-color: #f1f5f9 !important;
      color: #0f172a !important;
      font-weight: 800;
      font-family: monospace;
      padding: 4px 6px;
      border-top: 2px solid #0f172a;
    }
    .sign-section {
      margin-top: 16px;
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 16px;
      page-break-inside: avoid;
    }
    .sign-box { border-top: 1.5px solid #0f172a; padding-top: 6px; text-align: center; }
    .sign-title { font-size: 7.5pt; font-weight: 800; text-transform: uppercase; }
    .sign-sub { font-size: 6.5pt; color: #64748b; margin-top: 2px; }
  </style>
</head>
<body>
  <div class="sheet-wrapper">
    <div class="header-box">
      <div class="logo-container">
        <img src="${origin}/logo.png" alt="Flexicom Logo" class="logo-img" onerror="this.style.display='none'" />
        <div>
          <h1 class="company-title">FLEXICOM INDUSTRIES PVT. LTD.</h1>
          <h2 class="sheet-title">Lamination Division — Laminated Roll Stock (Lam Roll Stock)</h2>
        </div>
      </div>
      <div class="doc-meta">
        <div>Ref: <strong>${docRef}</strong></div>
        <div>Scope: <strong>${filterLabel}</strong></div>
        <div>Generated: <strong>${genTimestamp}</strong></div>
      </div>
    </div>

    <div class="kpi-row">
      <div class="kpi-card">
        <div class="kpi-label">Total Laminated Rolls</div>
        <div class="kpi-value">${summary.totalRolls} <span style="font-size: 8pt; font-weight: normal; color: #64748b;">Rolls</span></div>
        <div class="kpi-sub">${summary.uniqueQualitiesCount} Qualities in Stock</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Laminated Output Length</div>
        <div class="kpi-value" style="color: #0284c7;">${summary.totalOutputMeters.toLocaleString()} <span style="font-size: 8pt; font-weight: normal; color: #64748b;">Mtrs</span></div>
        <div class="kpi-sub">Input: ${summary.totalInputMeters.toLocaleString()} Mtrs</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Laminated Output Weight</div>
        <div class="kpi-value">${summary.totalOutputWeightKg.toFixed(1)} <span style="font-size: 8pt; font-weight: normal; color: #64748b;">Kg</span></div>
        <div class="kpi-sub">Input: ${summary.totalInputWeightKg.toFixed(1)} Kg</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Weight Diff &amp; Coating</div>
        <div class="kpi-value" style="color: #0f766e;">${fmtSigned(summary.totalWeightDiffKg)} <span style="font-size: 8pt; font-weight: normal; color: #64748b;">Kg</span></div>
        <div class="kpi-sub">Avg Coating: ${summary.avgCoating.toFixed(1)} g/m</div>
      </div>
    </div>

    <div class="section-title">1. Quality-Wise Laminated Stock Breakdown</div>
    <table class="data-table">
      <thead>
        <tr>
          <th style="width: 34px;">#</th>
          <th style="text-align: left;">Quality</th>
          <th style="width: 65px;">Rolls</th>
          <th style="width: 85px;">Input Wt (kg)</th>
          <th style="width: 95px;">Output Mtr</th>
          <th style="width: 90px;">Output Wt (kg)</th>
          <th style="width: 85px;">Weight Diff</th>
          <th style="width: 75px;">Avg Out</th>
          <th style="width: 75px;">Coating</th>
          <th style="width: 65px;">Share %</th>
        </tr>
      </thead>
      <tbody>
        ${qualitySummaryRows || `<tr><td colspan="10" style="text-align: center; padding: 10px; color: #64748b;">No quality data available</td></tr>`}
      </tbody>
      <tfoot>
        <tr>
          <td colspan="2" style="text-align: right;">QUALITY TOTAL:</td>
          <td style="text-align: center;">${summary.totalRolls}</td>
          <td style="text-align: right;">${summary.totalInputWeightKg.toFixed(1)}</td>
          <td style="text-align: right; color: #0284c7;">${summary.totalOutputMeters.toLocaleString()}</td>
          <td style="text-align: right;">${summary.totalOutputWeightKg.toFixed(1)}</td>
          <td style="text-align: right; color: #0f766e;">${fmtSigned(summary.totalWeightDiffKg)}</td>
          <td style="text-align: right;">${summary.averageWeightOutPerMeter.toFixed(1)}</td>
          <td style="text-align: right; color: #15803d;">${summary.avgCoating.toFixed(1)}</td>
          <td style="text-align: center;">100.0%</td>
        </tr>
      </tfoot>
    </table>

    <div class="section-title">2. Roll-Wise Laminated Stock Inventory (${rolls.length} Rolls)</div>
    <table class="data-table">
      <thead>
        <tr>
          <th style="width: 28px;">#</th>
          <th>Roll Number</th>
          <th style="text-align: left;">Quality</th>
          <th>Size</th>
          <th>Loom</th>
          <th>In Wt (kg)</th>
          <th>Out Mtr</th>
          <th>Out Wt (kg)</th>
          <th>Wt Diff</th>
          <th>Avg Out</th>
          <th>Coating</th>
          <th>Date</th>
          <th>Shift</th>
          <th style="text-align: left;">Operator</th>
        </tr>
      </thead>
      <tbody>
        ${detailedRollRows || `<tr><td colspan="14" style="text-align: center; padding: 14px; color: #64748b;">No laminated rolls in stock</td></tr>`}
      </tbody>
    </table>

    <div class="sign-section">
      <div class="sign-box">
        <div class="sign-title">Prepared By</div>
        <div class="sign-sub">Lamination Incharge</div>
      </div>
      <div class="sign-box">
        <div class="sign-title">Verified By</div>
        <div class="sign-sub">Quality Control</div>
      </div>
      <div class="sign-box">
        <div class="sign-title">Approved By</div>
        <div class="sign-sub">Plant Manager</div>
      </div>
    </div>
  </div>
</body>
</html>`.trim();
}
