import QRCode from "qrcode";

/**
 * Generates a compact, print-ready base64 SVG data URI synchronously for any QR payload
 * so it embeds cleanly in native HTML prints, reprints, and html2canvas -> jsPDF exports.
 */
export function generateQrSvgDataUri(payload: string): string {
  if (!payload) return "";
  try {
    const qr = QRCode.create(payload, { errorCorrectionLevel: "M" });
    const size = qr.modules.size;
    const data = qr.modules.data;
    const margin = 2;
    const viewSize = size + margin * 2;

    const pathParts: string[] = [];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (data[y * size + x]) {
          pathParts.push(`M${x + margin} ${y + margin}h1v1h-1z`);
        }
      }
    }

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewSize} ${viewSize}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#ffffff"/><path fill="#0f172a" d="${pathParts.join("")}"/></svg>`;
    const base64 =
      typeof Buffer !== "undefined"
        ? Buffer.from(svg, "utf8").toString("base64")
        : btoa(svg);
    return `data:image/svg+xml;base64,${base64}`;
  } catch {
    return "";
  }
}

export function buildDocumentVerifyPath(
  docRef: string,
  verifySig?: string | null
): string {
  const cleanRef = docRef.trim().toUpperCase();
  const base = `/verify/${encodeURIComponent(cleanRef)}`;
  return verifySig ? `${base}?s=${encodeURIComponent(verifySig.trim())}` : base;
}

export function buildDocumentVerifyUrl(params: {
  docRef: string;
  verifySig?: string | null;
  origin?: string | null;
}): string {
  const path = buildDocumentVerifyPath(params.docRef, params.verifySig);
  const cleanOrigin = (params.origin || "").replace(/\/+$/, "");
  return cleanOrigin ? `${cleanOrigin}${path}` : path;
}

export interface ParsedScannedQr {
  docRef: string;
  sig?: string;
}

/**
 * Extracts `docRef` and optional HMAC `sig` from scanned QR URLs or raw Doc Ref text.
 */
export function parseScannedQrPayload(rawInput: string): ParsedScannedQr | null {
  const trimmed = String(rawInput || "").trim();
  if (!trimmed) return null;

  // Handle full or relative URLs
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith("/")) {
    try {
      const url = new URL(trimmed, "https://plexi.local");
      const sig = url.searchParams.get("s")?.trim() || undefined;
      const refQuery = url.searchParams.get("ref")?.trim();

      const verifyMatch = url.pathname.match(/\/verify\/([^/?#]+)/i);
      if (verifyMatch?.[1]) {
        return {
          docRef: decodeURIComponent(verifyMatch[1]).trim().toUpperCase(),
          sig,
        };
      }

      if (refQuery) {
        return {
          docRef: refQuery.toUpperCase(),
          sig,
        };
      }
    } catch {
      // Fall through to raw ref parse
    }
  }

  // Raw Doc Ref text (e.g. "TPS-20261209-A-R01")
  const cleaned = trimmed.replace(/\s+/g, "").toUpperCase();
  if (/^[A-Z0-9._-]{3,120}$/.test(cleaned)) {
    return { docRef: cleaned };
  }

  return null;
}
