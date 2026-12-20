import {
  buildDocumentVerifyUrl,
  generateQrSvgDataUri,
} from "@/lib/document-control/qr-helper";

export interface ControlledPrintStampMeta {
  docRef: string;
  baseRef?: string;
  revision?: number;
  status?: "ISSUED" | "RETRACTED";
  issuedAt?: string | Date | null;
  issuedByName?: string | null;
  retractedAt?: string | Date | null;
  retractedByName?: string | null;
  retractReason?: string | null;
  isReprint?: boolean;
  isOfflineDraft?: boolean;
  authCode?: string | null;
  verifySig?: string | null;
  origin?: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function formatStampTimestamp(dt?: string | Date | null): string {
  if (!dt) {
    return new Date().toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });
  }
  const d = new Date(dt);
  if (Number.isNaN(d.getTime())) return String(dt);
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

/**
 * Stamps the authoritative revisioned `docRef`, controlled-copy strip,
 * and (if retracted) a high-visibility diagonal RETRACTED watermark onto any ERP print HTML.
 */
export function stampControlledPrintHtml(
  html: string,
  meta: ControlledPrintStampMeta
): string {
  if (!html) return html;

  let stamped = html;
  const escapedDocRef = escapeHtml(meta.docRef);

  const originUrl = (meta.origin || (typeof window !== "undefined" ? window.location.origin : "")).replace(/\/+$/, "");

  // Qualify logo asset path against active origin so images load cleanly on reprint across server & origins
  if (originUrl) {
    stamped = stamped.replace(
      /(src=["'])(?:https?:\/\/[^/"']+)?(\/logo\.png["'])/gi,
      `$1${escapeHtml(originUrl)}$2`
    );
  }

  // Replace un-revisioned baseRef tokens with exact issued docRef (unless already suffixed by -Rxx)
  if (meta.baseRef && meta.baseRef !== meta.docRef) {
    const baseRegex = new RegExp(`${escapeRegex(meta.baseRef)}(?!-R\\d+)`, "g");
    stamped = stamped.replace(baseRegex, escapedDocRef);
  }

  // Ensure <title> reflects the canonical revisioned docRef for print preview & PDF filenames
  if (/<title[^>]*>[\s\S]*?<\/title>/i.test(stamped)) {
    stamped = stamped.replace(/<title[^>]*>([\s\S]*?)<\/title>/i, (full, inner) =>
      String(inner).includes(escapedDocRef)
        ? full
        : `<title>${escapedDocRef} — ${String(inner).trim()}</title>`
    );
  } else if (/<head[^>]*>/i.test(stamped)) {
    stamped = stamped.replace(/<head[^>]*>/i, (m) => `${m}\n<title>${escapedDocRef}</title>`);
  }

  const isRetracted = meta.status === "RETRACTED";
  const isOfflineDraft = Boolean(meta.isOfflineDraft);
  const issuedTs = formatStampTimestamp(meta.issuedAt);
  const issuerLabel = escapeHtml(meta.issuedByName || "ERP User");
  const revLabel = `R${String(meta.revision || 1).padStart(2, "0")}`;
  const verifyDisplay = buildDocumentVerifyUrl({
    docRef: meta.docRef,
    verifySig: meta.verifySig,
    origin: originUrl,
  });
  const qrPayload = isOfflineDraft
    ? meta.docRef
    : originUrl
    ? verifyDisplay
    : `https://plexi-erp-two.vercel.app${verifyDisplay}`;
  const qrDataUri = generateQrSvgDataUri(qrPayload);

  const extraStyles = `
<style id="plexi-doc-control-styles">
  .plexi-doc-control-footer {
    margin-top: 10px;
    padding: 6px 10px;
    border: 1px solid ${isRetracted ? "#fecaca" : "#cbd5e1"};
    background: ${isRetracted ? "#fef2f2" : "#f8fafc"};
    border-radius: 4px;
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
    font-size: 8pt;
    color: #334155;
    page-break-inside: avoid;
  }
  .plexi-doc-control-ref {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-weight: 800;
    color: #0f172a;
    letter-spacing: 0.02em;
  }
  .plexi-doc-control-badge {
    display: inline-block;
    padding: 1px 6px;
    border-radius: 999px;
    font-size: 7pt;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    background: ${isRetracted ? "#fee2e2" : "#e2e8f0"};
    color: ${isRetracted ? "#991b1b" : "#1e293b"};
    border: 1px solid ${isRetracted ? "#fca5a5" : "#cbd5e1"};
  }
  .plexi-doc-retract-banner {
    margin-bottom: 10px;
    padding: 8px 12px;
    border: 2px solid #dc2626;
    background: #fef2f2;
    color: #7f1d1d;
    border-radius: 6px;
    font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
    font-size: 8.5pt;
    page-break-inside: avoid;
  }
  .plexi-doc-retract-watermark {
    position: fixed;
    top: 42%;
    left: 50%;
    transform: translate(-50%, -50%) rotate(-32deg);
    font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
    font-size: 56pt;
    font-weight: 900;
    letter-spacing: 0.14em;
    color: rgba(220, 38, 38, 0.16);
    border: 6px solid rgba(220, 38, 38, 0.16);
    padding: 12px 28px;
    pointer-events: none;
    z-index: 9999;
    white-space: nowrap;
  }
</style>`;

  const retractBannerHtml = isRetracted
    ? `
<div class="plexi-doc-retract-watermark">RETRACTED COPY</div>
<div class="plexi-doc-retract-banner">
  <strong>RETRACTED DOCUMENT (${escapedDocRef}) — DO NOT USE FOR OPERATIONS.</strong>
  Revoked by ${escapeHtml(meta.retractedByName || "Authorized User")} on ${escapeHtml(formatStampTimestamp(meta.retractedAt))}${
        meta.retractReason ? ` • Reason: ${escapeHtml(meta.retractReason)}` : ""
      }
</div>`
    : "";

  const footerStripHtml = `
<div class="plexi-doc-control-footer">
  <div style="display:flex;align-items:center;gap:10px;min-width:0;flex:1;">
    ${
      qrDataUri
        ? `<img src="${qrDataUri}" alt="Verify ${escapedDocRef}" width="58" height="58" style="width:58px;height:58px;border:1px solid #cbd5e1;border-radius:4px;background:#ffffff;flex-shrink:0;" />`
        : ""
    }
    <div style="min-width:0;">
      <div>
        <span class="plexi-doc-control-badge">${
          isRetracted
            ? "RETRACTED"
            : isOfflineDraft
            ? "OFFLINE DRAFT"
            : meta.isReprint
            ? "CONTROLLED REPRINT"
            : "VERIFIED ISSUE"
        }</span>
        <span style="margin-left:6px;">Doc Ref: <span class="plexi-doc-control-ref">${escapedDocRef}</span> (${escapeHtml(revLabel)})</span>
        ${
          meta.authCode
            ? `<span style="margin-left:8px;">Auth: <span class="plexi-doc-control-ref">${escapeHtml(meta.authCode)}</span></span>`
            : ""
        }
      </div>
      <div style="margin-top:3px;">
        Issued: <strong>${escapeHtml(issuedTs)}</strong> by <strong>${issuerLabel}</strong>
      </div>
      <div style="margin-top:2px;font-size:7.2pt;color:#64748b;word-break:break-all;">
        ${
          isOfflineDraft
            ? "Offline provisional printout — not yet registered in central server."
            : `Scan QR or verify: <span style="font-family:monospace;">${escapeHtml(qrPayload)}</span>`
        }
      </div>
    </div>
  </div>
</div>`;

  if (/<\/head>/i.test(stamped)) {
    stamped = stamped.replace(/<\/head>/i, `${extraStyles}\n</head>`);
  } else {
    stamped = `${extraStyles}\n${stamped}`;
  }

  if (retractBannerHtml) {
    if (/<body[^>]*>/i.test(stamped)) {
      stamped = stamped.replace(/<body[^>]*>/i, (match) => `${match}\n${retractBannerHtml}`);
    } else {
      stamped = `${retractBannerHtml}\n${stamped}`;
    }
  }

  if (/<\/body>/i.test(stamped)) {
    stamped = stamped.replace(/<\/body>/i, `${footerStripHtml}\n</body>`);
  } else {
    stamped = `${stamped}\n${footerStripHtml}`;
  }

  return stamped;
}
