import * as XLSX from "xlsx";

export interface DataCentreExportColumn<T = any> {
  key: string;
  label: string;
  align?: "left" | "center" | "right";
  width?: number;
  getValue: (row: T, index: number) => string | number | null | undefined;
}

export interface DataCentreExportConfig<T = any> {
  moduleKey: string;
  title: string;
  subtitle?: string;
  columns: DataCentreExportColumn<T>[];
  rows: T[];
  summaryStats?: Array<{ label: string; value: string | number }>;
  filtersSummary?: string;
  orientation?: "portrait" | "landscape";
}

function escapeHtml(value: string): string {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Generates an authoritative Document Control base reference for any Data Centre master sheet.
 */
export function buildDataCentreBaseRef(moduleKey: string, date = todayIsoDate()): string {
  const cleanKey = (moduleKey || "MASTER")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const compactDate = date.replace(/[^0-9]/g, "");
  return `DC-${cleanKey}-${compactDate}`;
}

/**
 * Formats Data Centre tabular records into a clean, auto-sized Excel (.xlsx) workbook and downloads it.
 */
export function generateDataCentreExcel<T = any>(config: DataCentreExportConfig<T>): string {
  const dateStr = todayIsoDate();
  const baseRef = buildDataCentreBaseRef(config.moduleKey, dateStr);
  const fileName = `FLEXICOM_${baseRef}.xlsx`;

  const headers = ["S.No", ...config.columns.map((c) => c.label)];
  const dataRows = config.rows.map((row, idx) => [
    idx + 1,
    ...config.columns.map((col) => {
      const val = col.getValue(row, idx);
      return val === null || val === undefined || val === "" ? "—" : val;
    }),
  ]);

  const sheetAoa: (string | number)[][] = [
    [`FLEXICOM INDUSTRIES PVT. LTD. — ${config.title.toUpperCase()}`],
    [
      `Generated: ${dateStr} | Records: ${config.rows.length}${
        config.filtersSummary ? ` | Filter: ${config.filtersSummary}` : ""
      }`,
    ],
    [],
    headers,
    ...dataRows,
  ];

  const ws = XLSX.utils.aoa_to_sheet(sheetAoa);
  ws["!merges"] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: Math.max(0, headers.length - 1) } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: Math.max(0, headers.length - 1) } },
  ];

  ws["!cols"] = [
    { wch: 7 },
    ...config.columns.map((col, colIdx) => {
      if (col.width) return { wch: col.width };
      const maxLen = Math.max(
        col.label.length,
        ...dataRows.map((r) => String(r[colIdx + 1] ?? "").length)
      );
      return { wch: Math.min(48, Math.max(12, maxLen + 3)) };
    }),
  ];

  const wb = XLSX.utils.book_new();
  const sheetTitle = config.title.replace(/[\\/?*[\]:]/g, "").slice(0, 31) || "Master Data";
  XLSX.utils.book_append_sheet(wb, ws, sheetTitle);
  XLSX.writeFile(wb, fileName);
  return fileName;
}

/**
 * Generates clean monochrome A4 print HTML compatible with Document Control stamping and headless PDF slicing.
 */
export function generateDataCentrePrintHtml<T = any>(config: DataCentreExportConfig<T>): string {
  const dateStr = todayIsoDate();
  const baseRef = buildDataCentreBaseRef(config.moduleKey, dateStr);
  const orientation =
    config.orientation || (config.columns.length > 6 ? "landscape" : "portrait");
  const printTimestamp = new Date().toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });

  const kpiCells = (config.summaryStats || []).slice(0, 6);
  const kpiHtml =
    kpiCells.length > 0
      ? `<table class="kpi-table"><tr>${kpiCells
          .map(
            (s) =>
              `<td style="width:${(100 / kpiCells.length).toFixed(2)}%;"><div class="kpi-label">${escapeHtml(
                s.label
              )}</div><div class="kpi-val">${escapeHtml(String(s.value))}</div></td>`
          )
          .join("")}</tr></table>`
      : "";

  const headerRowHtml = `<tr><th style="width:36px;text-align:center;">#</th>${config.columns
    .map(
      (col) =>
        `<th style="text-align:${col.align || "left"};">${escapeHtml(col.label)}</th>`
    )
    .join("")}</tr>`;

  const bodyRowsHtml =
    config.rows.length > 0
      ? config.rows
          .map((row, idx) => {
            const cells = config.columns
              .map((col) => {
                const raw = col.getValue(row, idx);
                const text =
                  raw === null || raw === undefined || raw === "" ? "—" : String(raw);
                return `<td style="text-align:${col.align || "left"};">${escapeHtml(text)}</td>`;
              })
              .join("");
            return `<tr><td style="text-align:center;font-weight:700;color:#475569;">${
              idx + 1
            }</td>${cells}</tr>`;
          })
          .join("")
      : `<tr><td colspan="${
          config.columns.length + 1
        }" style="text-align:center;color:#64748b;padding:12px;">No records available for the current filter.</td></tr>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(baseRef)}</title>
  <style>
    @page { size: A4 ${orientation}; margin: 8mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    html, body { margin: 0; padding: 0; background: #ffffff; color: #0f172a; font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; font-size: 8pt; line-height: 1.3; }
    .sheet-container { width: 100%; margin: 0 auto; }
    .header-container { border: 1.5px solid #0f172a; padding: 6px 10px; margin-bottom: 6px; background: #ffffff; }
    .company-title { font-size: 13pt; font-weight: 900; letter-spacing: 0.04em; text-transform: uppercase; color: #0f172a; }
    .company-sub { font-size: 7.5pt; font-weight: 600; color: #475569; margin-top: 1px; }
    .doc-main-heading { font-size: 10pt; font-weight: 800; letter-spacing: 0.05em; text-transform: uppercase; border-top: 1px solid #cbd5e1; margin-top: 4px; padding-top: 3px; color: #0f172a; }
    .doc-meta-strip { display: flex; flex-wrap: wrap; justify-content: center; gap: 10px; border-top: 1px solid #cbd5e1; margin-top: 4px; padding-top: 4px; font-size: 7.5pt; color: #334155; }
    .kpi-table { width: 100%; border-collapse: collapse; margin-bottom: 6px; }
    .kpi-table td { border: 1px solid #cbd5e1; padding: 4px 6px; text-align: center; background: #f8fafc; }
    .kpi-label { font-size: 6.5pt; font-weight: 700; text-transform: uppercase; color: #475569; }
    .kpi-val { font-size: 10pt; font-weight: 800; color: #0f172a; margin-top: 1px; font-family: ui-monospace, monospace; }
    .data-table { width: 100%; border-collapse: collapse; margin-bottom: 8px; }
    .data-table thead { display: table-header-group; }
    .data-table th { border: 1px solid #94a3b8; background: #f1f5f9; padding: 4px 5px; font-size: 7pt; font-weight: 800; text-transform: uppercase; color: #0f172a; }
    .data-table td { border: 1px solid #cbd5e1; padding: 3.5px 5px; font-size: 7.5pt; color: #0f172a; vertical-align: top; word-break: break-word; }
    .data-table tbody tr:nth-child(even) { background: #fafafa; }
    .avoid-break { break-inside: avoid; page-break-inside: avoid; }
    .sign-table { width: 100%; border-collapse: collapse; margin-top: 6px; border: 1px solid #94a3b8; }
    .sign-table td { width: 33.33%; border: 1px solid #94a3b8; padding: 4px 6px; text-align: center; }
    .sign-title { font-weight: 700; font-size: 6.5pt; text-transform: uppercase; color: #334155; margin-bottom: 18px; }
    .sign-line { border-top: 1px dotted #64748b; padding-top: 2px; font-size: 6.5pt; color: #64748b; }
    .footer-note { margin-top: 4px; font-size: 6.5pt; color: #64748b; display: flex; justify-content: space-between; }
  </style>
</head>
<body>
  <div class="sheet-container">
    <div class="header-container">
      <div style="display:flex;align-items:center;justify-content:space-between;">
        <div style="width:56px;display:flex;align-items:center;">
          <img src="/logo.png" alt="Flexicom Logo" style="height:40px;width:auto;object-fit:contain;" onerror="this.style.display='none'" />
        </div>
        <div style="flex:1;text-align:center;">
          <div class="company-title">Flexicom Industries Pvt. Ltd.</div>
          <div class="company-sub">Central Master Data Registry • Kathua Industrial Complex, Phase-II, Kathua (J&amp;K)</div>
          <div class="doc-main-heading">${escapeHtml(config.title)}</div>
        </div>
        <div style="width:56px;"></div>
      </div>
      <div class="doc-meta-strip">
        <span>Doc Ref: <strong>${escapeHtml(baseRef)}</strong></span>
        <span>•</span>
        <span>Records: <strong>${config.rows.length}</strong></span>
        <span>•</span>
        <span>Printed: <strong>${escapeHtml(printTimestamp)}</strong></span>
        ${
          config.filtersSummary
            ? `<span>•</span><span>Filter: <strong>${escapeHtml(config.filtersSummary)}</strong></span>`
            : ""
        }
      </div>
    </div>

    ${kpiHtml}

    <table class="data-table">
      <thead>${headerRowHtml}</thead>
      <tbody>${bodyRowsHtml}</tbody>
    </table>

    <div class="avoid-break">
      <table class="sign-table">
        <tr>
          <td>
            <div class="sign-title">Prepared By (Data Admin)</div>
            <div class="sign-line">Signature &amp; Date</div>
          </td>
          <td>
            <div class="sign-title">Verified By (Operations Head)</div>
            <div class="sign-line">Signature &amp; Stamp</div>
          </td>
          <td>
            <div class="sign-title">Approved By (Management)</div>
            <div class="sign-line">Signature &amp; Date</div>
          </td>
        </tr>
      </table>
      <div class="footer-note">
        <span>Flexicom ERP • Data Centre Master • ${escapeHtml(baseRef)}</span>
        <span>${escapeHtml(config.subtitle || config.title)}</span>
      </div>
    </div>
  </div>
</body>
</html>`;
}
