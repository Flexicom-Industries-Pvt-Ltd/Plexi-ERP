import * as XLSX from "xlsx";
import {
  downloadReportPdf,
  prepareIsolatedPrintHtml,
  sanitizePrintDocumentTitle,
} from "@/lib/shared/pdf-export";

function esc(v: unknown): string {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Converts a non-negative integer into Indian numbering system words (Thousand / Lakh / Crore).
 */
export function numberToIndianWords(num: number): string {
  const n = Math.round(Math.max(0, num));
  if (n === 0) return "Zero";
  const ones = [
    "",
    "One",
    "Two",
    "Three",
    "Four",
    "Five",
    "Six",
    "Seven",
    "Eight",
    "Nine",
    "Ten",
    "Eleven",
    "Twelve",
    "Thirteen",
    "Fourteen",
    "Fifteen",
    "Sixteen",
    "Thirteen",
    "Eighteen",
    "Nineteen",
  ];
  ones[13] = "Thirteen";
  ones[14] = "Fourteen";
  ones[15] = "Fifteen";
  ones[16] = "Sixteen";
  ones[17] = "Seventeen";
  const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

  const twoDigits = (x: number) =>
    x < 20 ? ones[x] : `${tens[Math.floor(x / 10)]}${x % 10 ? " " + ones[x % 10] : ""}`;
  const threeDigits = (x: number) =>
    x >= 100
      ? `${ones[Math.floor(x / 100)]} Hundred${x % 100 ? " " + twoDigits(x % 100) : ""}`
      : twoDigits(x);

  const crore = Math.floor(n / 10_000_000);
  const lakh = Math.floor((n % 10_000_000) / 100_000);
  const thousand = Math.floor((n % 100_000) / 1000);
  const rest = n % 1000;

  const parts: string[] = [];
  if (crore) parts.push(`${twoDigits(crore)} Crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (rest) parts.push(threeDigits(rest));
  return parts.join(" ").trim();
}

export interface AdvanceRequisitionSlipData {
  entryNo: string;
  requestDate: string;
  employeeCode: string;
  employeeName: string;
  department: string;
  designation?: string | null;
  reason?: string | null;
  againstType: string;
  billNo?: string | null;
  amountRequested: number;
  amountApproved: number;
  eligibleAmount: number;
  payableTillCutoff: number;
  attendanceDays: number;
  paymentMode: "BANK" | "CASH" | "CHEQUE";
  deductMonth: string;
  status: string;
  deptInchargeRemark?: string | null;
  deptInchargeBy?: string | null;
  hrRemark?: string | null;
  hrBy?: string | null;
  accountantRemark?: string | null;
  accountantBy?: string | null;
  commercialRemark?: string | null;
  sanctionBy?: string | null;
  bankName?: string | null;
  ifscCode?: string | null;
  bankAccountNo?: string | null;
}

/**
 * Generates HTML matching Flexicom's physical Payment Requisition slip (`A5 landscape`).
 */
export function generateAdvanceRequisitionSlipHtml(data: AdvanceRequisitionSlipData): string {
  const effectiveAmt = data.amountApproved > 0 ? data.amountApproved : data.amountRequested;
  const words = numberToIndianWords(effectiveAmt);
  const reqWords = numberToIndianWords(data.amountRequested);
  const isAdvance = data.againstType !== "BILL_NO";
  const deductDisplay = data.deductMonth || "______";

  const checkBox = (checked: boolean) =>
    `<span style="display:inline-flex;align-items:center;justify-content:center;width:13px;height:13px;border:1.2px solid #0f172a;margin-right:4px;font-weight:900;font-size:9pt;">${
      checked ? "&#10003;" : "&nbsp;"
    }</span>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Payment Requisition - ${esc(data.entryNo)}</title>
  <style>
    @page { size: A5 landscape; margin: 7mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body { margin: 0; font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; color: #0f172a; font-size: 9pt; line-height: 1.35; }
    .slip { border: 1.8px solid #0f172a; padding: 10px 14px; }
    .top { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 1.5px solid #0f172a; padding-bottom: 6px; margin-bottom: 8px; }
    .company { font-size: 13pt; font-weight: 900; text-decoration: underline; letter-spacing: 0.03em; }
    .subhead { font-size: 10.5pt; font-weight: 800; margin-top: 2px; }
    .slno { font-size: 9pt; font-weight: 700; text-align: right; }
    .row { display: flex; gap: 12px; margin-bottom: 6px; align-items: baseline; }
    .field { flex: 1; display: flex; align-items: baseline; gap: 6px; }
    .lbl { font-weight: 700; white-space: nowrap; }
    .val { flex: 1; border-bottom: 1px dotted #475569; padding: 0 4px 1px; font-weight: 600; min-height: 16px; }
    .divider { border-top: 1.2px solid #0f172a; margin: 8px 0; }
    .remarks-box { margin-bottom: 5px; display: flex; gap: 6px; }
    .sign-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-top: 22px; text-align: center; font-size: 7.8pt; font-weight: 700; }
    .sign-col { border-top: 1px dotted #334155; padding-top: 3px; }
    .meta-pill { font-size: 7.5pt; color: #475569; background: #f8fafc; border: 1px solid #cbd5e1; padding: 4px 8px; margin-bottom: 6px; display: flex; justify-content: space-between; }
  </style>
</head>
<body>
  <div class="slip">
    <div class="top">
      <div style="display:flex;align-items:center;gap:10px;">
        <img src="/logo.png" alt="Logo" style="height:36px;width:auto;" onerror="this.style.display='none'" />
        <div>
          <div class="company">FLEXICOM INDUSTRIES PRIVATE LIMITED</div>
          <div class="subhead">Payment Requisition (${esc(data.status.replace(/_/g, " "))})</div>
        </div>
      </div>
      <div class="slno">
        <div>SL. NO.: <span style="font-family:monospace;">${esc(data.entryNo)}</span></div>
        <div style="font-size:8pt;color:#475569;">Date: ${esc(data.requestDate)}</div>
      </div>
    </div>

    <div class="meta-pill">
      <span>ID: <strong>${esc(data.employeeCode)}</strong> | Attd Days: <strong>${data.attendanceDays}</strong></span>
      <span>Earned Till Cutoff: <strong>Rs ${data.payableTillCutoff.toLocaleString("en-IN")}</strong></span>
      <span>20% Eligible: <strong>Rs ${data.eligibleAmount.toLocaleString("en-IN")}</strong></span>
    </div>

    <div class="row">
      <div class="field"><span class="lbl">Name:</span><span class="val">${esc(data.employeeName)} (${esc(data.employeeCode)})</span></div>
      <div class="field"><span class="lbl">Department:</span><span class="val">${esc(data.department)}${data.designation ? ` — ${esc(data.designation)}` : ""}</span></div>
    </div>

    <div class="row">
      <div class="field"><span class="lbl">Reason:</span><span class="val">${esc(data.reason || "Salary Advance")}</span></div>
    </div>

    <div class="row">
      <div class="field">
        <span class="lbl">Against:</span>
        <span style="display:inline-flex;align-items:center;gap:12px;">
          <span>${checkBox(isAdvance)} Advance</span>
          <span>${checkBox(!isAdvance)} Bill No. ${data.billNo ? `(${esc(data.billNo)})` : ""}</span>
        </span>
      </div>
      <div class="field"><span class="lbl">Amount Request:</span><span class="val">Rs ${data.amountRequested.toLocaleString("en-IN")}/-</span></div>
    </div>

    <div class="row">
      <div class="field"><span class="lbl">Rupees:</span><span class="val">${esc(reqWords)} Only</span></div>
    </div>

    <div class="row">
      <div class="field">
        <span class="lbl">Payment Mode:</span>
        <span style="display:inline-flex;align-items:center;gap:12px;">
          <span>${checkBox(data.paymentMode === "CASH")} Cash</span>
          <span>${checkBox(data.paymentMode === "CHEQUE")} Cheque</span>
          <span>${checkBox(data.paymentMode === "BANK")} Bank Transfer</span>
        </span>
      </div>
      ${
        data.paymentMode === "BANK" && data.bankAccountNo
          ? `<div class="field"><span class="lbl">Bank A/c:</span><span class="val">${esc(data.bankName || "")} • ${esc(data.bankAccountNo)} (${esc(data.ifscCode || "")})</span></div>`
          : ""
      }
    </div>

    <div class="divider"></div>

    <div class="remarks-box"><span class="lbl">Remarks (HR &amp; Admin):</span><span class="val">${esc(data.hrRemark || "")}${data.hrBy ? ` — ${esc(data.hrBy)}` : ""}</span></div>
    <div class="remarks-box"><span class="lbl">Remarks (Accountants):</span><span class="val">${esc(data.accountantRemark || "")}${data.accountantBy ? ` — ${esc(data.accountantBy)}` : ""}</span></div>
    <div class="remarks-box"><span class="lbl">Remarks (Commercial):</span><span class="val">${esc(data.commercialRemark || "")}</span></div>

    <div class="row" style="margin-top:6px;">
      <div class="field"><span class="lbl">Amount Approved:</span><span class="val"><strong>Rs ${effectiveAmt.toLocaleString("en-IN")}/-</strong> (To be deducted against salary for ${esc(deductDisplay)})</span></div>
    </div>
    <div class="row">
      <div class="field"><span class="lbl">(Rupees:</span><span class="val">${esc(words)} Only)</span></div>
    </div>

    <div class="sign-grid">
      <div>
        <div style="min-height:14px;font-weight:500;color:#475569;">${esc(data.deptInchargeBy || "")}</div>
        <div class="sign-col">Department In charge Recommendation</div>
      </div>
      <div>
        <div style="min-height:14px;font-weight:500;color:#475569;">${esc(data.sanctionBy || "")}</div>
        <div class="sign-col">Sanction Authority</div>
      </div>
      <div>
        <div style="min-height:14px;font-weight:500;color:#475569;">${esc(data.accountantBy || "")}</div>
        <div class="sign-col">Accountant</div>
      </div>
      <div>
        <div style="min-height:14px;font-weight:500;color:#475569;">${esc(data.hrBy || "")}</div>
        <div class="sign-col">HR Department</div>
      </div>
    </div>
  </div>
</body>
</html>`;
}

export interface HrTableExportOptions {
  title: string;
  subtitle?: string;
  fileName: string;
  headers: string[];
  rows: (string | number)[][];
  kpis?: Array<{ label: string; value: string | number }>;
  orientation?: "portrait" | "landscape";
}

export function exportHrExcel(opts: HrTableExportOptions): string {
  const aoa: (string | number)[][] = [
    [`FLEXICOM INDUSTRIES PVT. LTD. — ${opts.title.toUpperCase()}`],
    [opts.subtitle || `Generated: ${new Date().toISOString().slice(0, 10)} | Records: ${opts.rows.length}`],
    [],
    opts.headers,
    ...opts.rows,
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!merges"] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: Math.max(0, opts.headers.length - 1) } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: Math.max(0, opts.headers.length - 1) } },
  ];
  ws["!cols"] = opts.headers.map((h, i) => {
    const maxLen = Math.max(h.length, ...opts.rows.map((r) => String(r[i] ?? "").length));
    return { wch: Math.min(36, Math.max(9, maxLen + 2)) };
  });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, opts.title.replace(/[\\/?*[\]:]/g, "").slice(0, 31) || "HR");
  const safeName = opts.fileName.endsWith(".xlsx") ? opts.fileName : `${opts.fileName}.xlsx`;
  XLSX.writeFile(wb, safeName);
  return safeName;
}

export function generateHrReportHtml(opts: HrTableExportOptions): string {
  const orientation = opts.orientation || (opts.headers.length > 8 ? "landscape" : "portrait");
  const kpiHtml = opts.kpis?.length
    ? `<table style="width:100%;border-collapse:collapse;margin-bottom:6px;"><tr>${opts.kpis
        .map(
          (k) =>
            `<td style="border:1px solid #cbd5e1;background:#f8fafc;padding:4px 6px;text-align:center;"><div style="font-size:6.5pt;font-weight:700;color:#475569;text-transform:uppercase;">${esc(
              k.label
            )}</div><div style="font-size:9.5pt;font-weight:800;font-family:monospace;">${esc(
              k.value
            )}</div></td>`
        )
        .join("")}</tr></table>`
    : "";

  const ths = opts.headers.map((h) => `<th>${esc(h)}</th>`).join("");
  const trs = opts.rows
    .map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`)
    .join("");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${esc(opts.fileName.replace(/\.[^.]+$/, ""))}</title>
  <style>
    @page { size: A4 ${orientation}; margin: 7mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body { margin: 0; font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; color: #0f172a; font-size: 7.5pt; }
    .hdr { border: 1.5px solid #0f172a; padding: 6px 10px; margin-bottom: 6px; display: flex; justify-content: space-between; align-items: center; }
    table.grid { width: 100%; border-collapse: collapse; }
    table.grid thead { display: table-header-group; }
    table.grid th { border: 1px solid #94a3b8; background: #f1f5f9; padding: 3.5px 4px; font-size: 6.5pt; font-weight: 800; text-transform: uppercase; text-align: left; }
    table.grid td { border: 1px solid #cbd5e1; padding: 3px 4px; font-size: 7pt; vertical-align: top; }
    table.grid tbody tr:nth-child(even) { background: #fafafa; }
  </style>
</head>
<body>
  <div class="hdr">
    <div style="display:flex;align-items:center;gap:8px;">
      <img src="/logo.png" alt="Logo" style="height:34px;width:auto;" onerror="this.style.display='none'" />
      <div>
        <div style="font-size:12pt;font-weight:900;text-transform:uppercase;">Flexicom Industries Pvt. Ltd.</div>
        <div style="font-size:7pt;color:#475569;">HR &amp; Time Office • ${esc(opts.subtitle || "")}</div>
      </div>
    </div>
    <div style="text-align:right;">
      <div style="font-size:9.5pt;font-weight:800;text-transform:uppercase;">${esc(opts.title)}</div>
      <div style="font-size:7pt;color:#475569;">Rows: ${opts.rows.length} | Printed: ${esc(new Date().toLocaleDateString("en-IN"))}</div>
    </div>
  </div>
  ${kpiHtml}
  <table class="grid"><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table>
</body>
</html>`;
}

export async function printOrSaveHrHtml(
  mode: "print" | "pdf",
  html: string,
  title: string,
  fileName: string
) {
  if (mode === "print") {
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    const prepared = prepareIsolatedPrintHtml(html, origin);
    const iframe = document.createElement("iframe");
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    document.body.appendChild(iframe);
    const prevTitle = document.title;
    document.title = sanitizePrintDocumentTitle(fileName || title);
    const doc = iframe.contentWindow?.document;
    if (doc) {
      doc.open();
      doc.write(prepared);
      doc.close();
      setTimeout(() => {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
        setTimeout(() => {
          document.title = prevTitle;
          iframe.remove();
        }, 1000);
      }, 250);
    } else {
      document.title = prevTitle;
      iframe.remove();
    }
    return;
  }
  await downloadReportPdf({
    getHtml: () => html,
    fileName,
    title,
  });
}
