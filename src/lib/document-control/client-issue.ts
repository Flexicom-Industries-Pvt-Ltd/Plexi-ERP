"use client";

import { toast } from "sonner";
import {
  DocumentChannel,
  formatRevisionedDocRef,
  IssueDocumentDescriptor,
  sanitizeBaseRef,
} from "@/lib/document-control/document-registry";
import {
  ControlledPrintStampMeta,
  stampControlledPrintHtml,
} from "@/lib/document-control/html-stamp";
import { sanitizePrintDocumentTitle } from "@/lib/shared/pdf-export";

export interface IssuedDocumentResult {
  docRef: string;
  baseRef: string;
  revision: number;
  status: "ISSUED" | "RETRACTED";
  issuedAt: string;
  issuedByName?: string | null;
  authCode?: string | null;
  verifySig?: string | null;
  isFallback?: boolean;
}

/**
 * Parses JSON API responses created by either direct `apiSuccess(payload)` / `apiError(message)`
 * or `{ success: true, data }` envelopes without assuming a single shape.
 */
export async function parseDocumentApiResponse<T>(
  res: Response,
  fallbackErrorMessage: string
): Promise<T> {
  const json = await res.json().catch(() => null);
  if (!res.ok || json?.success === false) {
    const errMsg =
      (typeof json?.error === "string" ? json.error : json?.error?.message) ||
      json?.message ||
      fallbackErrorMessage;
    throw new Error(errMsg);
  }

  const payload =
    json && typeof json === "object" && "data" in json && json.success === true
      ? json.data
      : json;

  if (!payload || typeof payload !== "object") {
    throw new Error(fallbackErrorMessage);
  }

  return payload as T;
}

/**
 * Registers an issued document copy on the server and returns its revisioned Doc Ref (`-R01`, `-R02`).
 * Degrades gracefully if offline so shop-floor printing is never blocked.
 */
export async function issueControlledDocumentRecord(
  descriptor: IssueDocumentDescriptor,
  channel: DocumentChannel = "PRINT",
  documentHtml?: string | null
): Promise<IssuedDocumentResult> {
  const cleanBase = sanitizeBaseRef(descriptor.baseRef);

  try {
    const res = await fetch("/api/documents/issue", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...descriptor,
        baseRef: cleanBase,
        channel,
        ...(documentHtml ? { documentHtml } : {}),
      }),
    });

    const data = await parseDocumentApiResponse<Partial<IssuedDocumentResult>>(
      res,
      "Failed to register issued document"
    );
    if (!data?.docRef) {
      throw new Error("Missing docRef in issuance response");
    }

    return {
      docRef: data.docRef,
      baseRef: data.baseRef || cleanBase,
      revision: Number(data.revision || 1),
      status: data.status === "RETRACTED" ? "RETRACTED" : "ISSUED",
      issuedAt: data.issuedAt || new Date().toISOString(),
      issuedByName: data.issuedByName || null,
      authCode: data.authCode || null,
      verifySig: data.verifySig || null,
      isFallback: false,
    };
  } catch (err) {
    console.warn("[DocumentControl] Offline/fallback issuance:", err);
    return {
      docRef: formatRevisionedDocRef(cleanBase, 1),
      baseRef: cleanBase,
      revision: 1,
      status: "ISSUED",
      issuedAt: new Date().toISOString(),
      issuedByName: null,
      isFallback: true,
    };
  }
}

function extractHtmlTitle(html: string): string | null {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!match?.[1]) return null;
  const decoded = match[1]
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
  return decoded || null;
}

function applyTemporaryPrintDocumentTitle(title?: string | null): () => void {
  if (typeof document === "undefined" || !title) {
    return () => {};
  }
  const previousTitle = document.title;
  const cleanTitle = sanitizePrintDocumentTitle(title);
  if (!cleanTitle) {
    return () => {};
  }

  let restored = false;
  document.title = cleanTitle;

  const restore = () => {
    if (restored) return;
    restored = true;
    document.title = previousTitle;
    window.removeEventListener("afterprint", restore);
  };

  window.addEventListener("afterprint", restore, { once: true });
  // Fallback restore in case a browser/Electron skips window afterprint on iframe print
  window.setTimeout(restore, 60_000);
  return restore;
}

/**
 * Shared hidden-iframe print engine waiting for images cleanly with window.open fallback.
 * Temporarily applies `documentTitle` to the active document so Print -> "Save as PDF"
 * pre-fills the exact same sanitized filename as the Download/Save PDF button.
 */
export function printHtmlViaIframe(
  html: string,
  iframeId = "plexi-controlled-print-iframe",
  documentTitle?: string
): void {
  if (typeof document === "undefined") return;

  const resolvedTitle = documentTitle || extractHtmlTitle(html) || undefined;

  let iframe = document.getElementById(iframeId) as HTMLIFrameElement | null;
  if (!iframe) {
    iframe = document.createElement("iframe");
    iframe.id = iframeId;
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    document.body.appendChild(iframe);
  }

  const doc = iframe.contentWindow?.document || iframe.contentDocument;
  if (!doc || !iframe.contentWindow) {
    fallbackWindowPrint(html, resolvedTitle);
    return;
  }

  doc.open();
  doc.write(html);
  doc.close();

  let printed = false;
  const triggerPrint = () => {
    if (printed) return;
    printed = true;
    const restoreTitle = applyTemporaryPrintDocumentTitle(resolvedTitle);
    try {
      const cw = iframe?.contentWindow;
      if (cw) {
        cw.addEventListener("afterprint", restoreTitle, { once: true });
        cw.focus();
        cw.print();
      } else {
        restoreTitle();
      }
    } catch (err) {
      restoreTitle();
      console.error("Iframe print failed, falling back to window.open", err);
      fallbackWindowPrint(html, resolvedTitle);
    }
  };

  const imgs = Array.from(doc.images || []);
  const pendingImgs = imgs.filter((img) => !img.complete);
  if (pendingImgs.length > 0) {
    let remaining = pendingImgs.length;
    const done = () => {
      remaining -= 1;
      if (remaining <= 0) setTimeout(triggerPrint, 80);
    };
    pendingImgs.forEach((img) => {
      img.addEventListener("load", done, { once: true });
      img.addEventListener("error", done, { once: true });
    });
    setTimeout(triggerPrint, 900);
  } else {
    setTimeout(triggerPrint, 220);
  }
}

function fallbackWindowPrint(html: string, documentTitle?: string): void {
  const win = window.open("", "_blank", "width=1100,height=820");
  if (!win) {
    toast.error("Pop-up blocked. Please allow pop-ups or try printing again.");
    return;
  }
  win.document.open();
  win.document.write(html);
  win.document.close();
  if (documentTitle) {
    win.document.title = sanitizePrintDocumentTitle(documentTitle);
  }
  win.focus();
  setTimeout(() => {
    try {
      win.print();
    } catch {}
  }, 300);
}

/**
 * Registers the document copy in Document Control, stamps its authoritative revisioned `docRef`,
 * and triggers native print via iframe with matching `docRef` PDF filename.
 */
export async function issueAndPrintDocument(options: {
  descriptor: IssueDocumentDescriptor;
  generateHtml: () => string;
  iframeId?: string;
  onIssued?: (issued: IssuedDocumentResult) => void;
}): Promise<IssuedDocumentResult> {
  const rawHtml = options.generateHtml();
  const issued = await issueControlledDocumentRecord(
    options.descriptor,
    "PRINT",
    rawHtml
  );
  if (issued.isFallback) {
    toast.warning("Printed locally (Document Control sync skipped while offline).");
  }

  const stampMeta: ControlledPrintStampMeta = {
    docRef: issued.docRef,
    baseRef: issued.baseRef,
    revision: issued.revision,
    status: issued.status,
    issuedAt: issued.issuedAt,
    issuedByName: issued.issuedByName,
    authCode: issued.authCode,
    verifySig: issued.verifySig,
    isOfflineDraft: issued.isFallback,
    origin: typeof window !== "undefined" ? window.location.origin : "",
  };

  const stampedHtml = stampControlledPrintHtml(rawHtml, stampMeta);
  options.onIssued?.(issued);
  printHtmlViaIframe(stampedHtml, options.iframeId, issued.docRef);
  return issued;
}
