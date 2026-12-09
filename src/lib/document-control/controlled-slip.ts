import {
  getDocumentTypeLabel,
  getSourceModuleLabel,
} from "@/lib/document-control/document-registry";
import { stampControlledPrintHtml } from "@/lib/document-control/html-stamp";

export interface ControlledSlipData {
  docRef: string;
  baseRef: string;
  revision: number;
  sourceModule: string;
  docType: string;
  title: string;
  channel: string;
  status: "ISSUED" | "RETRACTED";
  businessDate?: string | null;
  shiftName?: string | null;
  machineNo?: string | null;
  referenceTag?: string | null;
  summarySnapshot?: Record<string, unknown> | null;
  issuedByName?: string | null;
  issuedAt: string | Date;
  retractedByName?: string | null;
  retractedAt?: string | Date | null;
  retractReason?: string | null;
  authCode?: string | null;
  verifySig?: string | null;
}

function escapeHtml(value: unknown): string {
  return String(value ?? "—")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatDateTime(dt?: string | Date | null): string {
  if (!dt) return "—";
  const d = new Date(dt);
  if (Number.isNaN(d.getTime())) return String(dt);
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });
}

function formatSnapshotKey(key: string): string {
  return key
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Generates an official A4 Controlled Document Control Verification & Snapshot Copy
 * printable directly from the Document Control Register (including RETRACTED watermarks).
 */
export function generateControlledVerificationHtml(doc: ControlledSlipData): string {
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const snapshotEntries =
    doc.summarySnapshot && typeof doc.summarySnapshot === "object"
      ? Object.entries(doc.summarySnapshot)
      : [];

  const snapshotRowsHtml =
    snapshotEntries.length > 0
      ? snapshotEntries
          .map(
            ([k, v]) => `
            <tr>
              <td style="padding:7px 10px;border-bottom:1px solid #e2e8f0;color:#475569;font-weight:600;width:40%;">${escapeHtml(formatSnapshotKey(k))}</td>
              <td style="padding:7px 10px;border-bottom:1px solid #e2e8f0;color:#0f172a;font-family:ui-monospace,monospace;">${escapeHtml(v)}</td>
            </tr>`
          )
          .join("")
      : `<tr><td colspan="2" style="padding:12px;text-align:center;color:#64748b;">No additional summary KPIs captured for this printout.</td></tr>`;

  const rawHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Controlled Document Record — ${escapeHtml(doc.docRef)}</title>
  <style>
    @page { size: A4 portrait; margin: 14mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
      color: #111827;
      background: #ffffff;
      font-size: 9.5pt;
      line-height: 1.45;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #0f172a;
      padding-bottom: 12px;
      margin-bottom: 16px;
    }
    .brand { display: flex; align-items: center; gap: 10px; }
    .brand img { height: 38px; width: auto; }
    .meta-grid {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 10px;
      margin-bottom: 16px;
    }
    .meta-box {
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      padding: 8px 10px;
      background: #f8fafc;
    }
    .meta-label {
      font-size: 7.5pt;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: #64748b;
      font-weight: 700;
    }
    .meta-val {
      font-size: 9.5pt;
      font-weight: 700;
      color: #0f172a;
      margin-top: 2px;
      word-break: break-word;
    }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
    table { width: 100%; border-collapse: collapse; border: 1px solid #e2e8f0; border-radius: 6px; overflow: hidden; }
    th { text-align: left; background: #f1f5f9; padding: 8px 10px; font-size: 8pt; text-transform: uppercase; letter-spacing: 0.05em; color: #334155; border-bottom: 1px solid #cbd5e1; }
  </style>
</head>
<body>
  <div class="header">
    <div class="brand">
      ${origin ? `<img src="${escapeHtml(origin)}/logo.png" alt="Flexicom Logo" />` : ""}
      <div>
        <div style="font-size:12pt;font-weight:800;letter-spacing:-0.02em;">FLEXICOM INDUSTRIES PVT. LTD.</div>
        <div style="font-size:8.5pt;color:#475569;">Controlled Document Register • Verification &amp; Snapshot Certificate</div>
      </div>
    </div>
    <div style="text-align:right;">
      <div style="font-size:7.5pt;text-transform:uppercase;color:#64748b;font-weight:700;">Document Reference</div>
      <div class="mono" style="font-size:11pt;font-weight:800;color:#0f172a;">${escapeHtml(doc.docRef)}</div>
      <div style="font-size:8pt;color:#475569;">Revision R${String(doc.revision).padStart(2, "0")} • ${escapeHtml(doc.channel)}</div>
    </div>
  </div>

  <div style="margin-bottom:14px;">
    <div style="font-size:11pt;font-weight:800;color:#0f172a;">${escapeHtml(doc.title)}</div>
    <div style="font-size:8.5pt;color:#475569;">${escapeHtml(getSourceModuleLabel(doc.sourceModule))} &bull; ${escapeHtml(getDocumentTypeLabel(doc.docType))}</div>
  </div>

  <div class="meta-grid">
    <div class="meta-box">
      <div class="meta-label">Base Reference</div>
      <div class="meta-val mono">${escapeHtml(doc.baseRef)}</div>
    </div>
    <div class="meta-box">
      <div class="meta-label">Reference Tag / Roll / Truck</div>
      <div class="meta-val mono">${escapeHtml(doc.referenceTag)}</div>
    </div>
    <div class="meta-box">
      <div class="meta-label">Business Date / Shift</div>
      <div class="meta-val">${escapeHtml(doc.businessDate || "—")} ${doc.shiftName ? `• ${escapeHtml(doc.shiftName)}` : ""}</div>
    </div>
    <div class="meta-box">
      <div class="meta-label">Machine / Line</div>
      <div class="meta-val">${escapeHtml(doc.machineNo)}</div>
    </div>
    <div class="meta-box">
      <div class="meta-label">Issued By</div>
      <div class="meta-val">${escapeHtml(doc.issuedByName || "ERP User")}</div>
    </div>
    <div class="meta-box">
      <div class="meta-label">Issued Timestamp</div>
      <div class="meta-val">${escapeHtml(formatDateTime(doc.issuedAt))}</div>
    </div>
  </div>

  <table>
    <thead>
      <tr>
        <th colspan="2">Captured Issuance Snapshot Metadata</th>
      </tr>
    </thead>
    <tbody>
      ${snapshotRowsHtml}
    </tbody>
  </table>
</body>
</html>`;

  return stampControlledPrintHtml(rawHtml, {
    docRef: doc.docRef,
    baseRef: doc.baseRef,
    revision: doc.revision,
    status: doc.status,
    issuedAt: doc.issuedAt,
    issuedByName: doc.issuedByName,
    retractedAt: doc.retractedAt,
    retractedByName: doc.retractedByName,
    retractReason: doc.retractReason,
    isReprint: doc.status === "ISSUED",
    authCode: doc.authCode,
    verifySig: doc.verifySig,
    origin,
  });
}
