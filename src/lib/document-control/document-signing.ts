import crypto from "crypto";

function getDocumentSigningSecret(): string {
  return (
    process.env.DOCUMENT_SIGNING_SECRET ||
    process.env.AUTH_SECRET ||
    process.env.NEXTAUTH_SECRET ||
    "plexi-erp-doc-verify-v1"
  );
}

/**
 * Computes a deterministic SHA-256 hex content digest for an issued document snapshot.
 */
export function computeDocumentContentHash(params: {
  baseRef: string;
  sourceModule: string;
  docType: string;
  title: string;
  summarySnapshot?: unknown;
  documentHtml?: string | null;
}): string {
  const canonicalPayload = JSON.stringify({
    baseRef: params.baseRef.trim().toUpperCase(),
    sourceModule: params.sourceModule.trim().toUpperCase(),
    docType: params.docType.trim().toUpperCase(),
    title: params.title.trim(),
    summarySnapshot: params.summarySnapshot ?? null,
    documentHtmlLength: params.documentHtml ? params.documentHtml.length : 0,
    documentHtmlHash: params.documentHtml
      ? crypto.createHash("sha256").update(params.documentHtml, "utf8").digest("hex")
      : null,
  });

  return crypto.createHash("sha256").update(canonicalPayload, "utf8").digest("hex");
}

/**
 * Generates a short human-readable verification code printed beside the QR (`CHK-XXXXXXXX`).
 */
export function computeDocumentAuthCode(
  docRef: string,
  contentHash?: string | null
): string {
  const digest = crypto
    .createHash("sha256")
    .update(`${docRef.trim().toUpperCase()}|${contentHash || ""}`, "utf8")
    .digest("hex");
  return `CHK-${digest.slice(0, 8).toUpperCase()}`;
}

/**
 * Computes an HMAC-SHA256 verification signature bound to the immutable issuance metadata.
 * Truncated to 16 hex chars (64-bit MAC) for compact, scannable QR URLs.
 */
export function computeDocumentVerifySig(params: {
  docRef: string;
  baseRef: string;
  revision: number;
  sourceModule: string;
  docType: string;
  contentHash?: string | null;
}): string {
  const canonical = [
    params.docRef.trim().toUpperCase(),
    params.baseRef.trim().toUpperCase(),
    String(params.revision),
    params.sourceModule.trim().toUpperCase(),
    params.docType.trim().toUpperCase(),
    params.contentHash || "",
  ].join("|");

  return crypto
    .createHmac("sha256", getDocumentSigningSecret())
    .update(canonical, "utf8")
    .digest("hex")
    .slice(0, 16);
}

/**
 * Constant-time HMAC verification against tampered or forged QR query parameters.
 */
export function verifyDocumentSignature(
  params: {
    docRef: string;
    baseRef: string;
    revision: number;
    sourceModule: string;
    docType: string;
    contentHash?: string | null;
  },
  providedSig?: string | null
): boolean {
  const cleanProvided = String(providedSig || "").trim().toLowerCase();
  if (!/^[a-f0-9]{16}$/.test(cleanProvided)) {
    return false;
  }

  const expected = computeDocumentVerifySig(params);
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(cleanProvided, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
