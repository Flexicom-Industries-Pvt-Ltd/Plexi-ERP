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

export interface IssuedDocumentResult {
  docRef: string;
  baseRef: string;
  revision: number;
  status: "ISSUED" | "RETRACTED";
  issuedAt: string;
  issuedByName?: string | null;
  isFallback?: boolean;
}

/**
 * Registers an issued document copy on the server and returns its revisioned Doc Ref (`-R01`, `-R02`).
 * Degrades gracefully if offline so shop-floor printing is never blocked.
 */
export async function issueControlledDocumentRecord(
  descriptor: IssueDocumentDescriptor,
  channel: DocumentChannel = "PRINT"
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
      }),
    });

    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.success || !json?.data?.docRef) {
      throw new Error(json?.error?.message || "Failed to register issued document");
    }

    return {
      docRef: json.data.docRef,
      baseRef: json.data.baseRef || cleanBase,
      revision: Number(json.data.revision || 1),
      status: json.data.status === "RETRACTED" ? "RETRACTED" : "ISSUED",
      issuedAt: json.data.issuedAt || new Date().toISOString(),
      issuedByName: json.data.issuedByName || null,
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

/**
 * Shared hidden-iframe print engine waiting for images cleanly with window.open fallback.
 */
export function printHtmlViaIframe(
  html: string,
  iframeId = "plexi-controlled-print-iframe"
): void {
  if (typeof document === "undefined") return;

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
    fallbackWindowPrint(html);
    return;
  }

  doc.open();
  doc.write(html);
  doc.close();

  let printed = false;
  const triggerPrint = () => {
    if (printed) return;
    printed = true;
    try {
      iframe?.contentWindow?.focus();
      iframe?.contentWindow?.print();
    } catch (err) {
      console.error("Iframe print failed, falling back to window.open", err);
      fallbackWindowPrint(html);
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

function fallbackWindowPrint(html: string): void {
  const win = window.open("", "_blank", "width=1100,height=820");
  if (!win) {
    toast.error("Pop-up blocked. Please allow pop-ups or try printing again.");
    return;
  }
  win.document.open();
  win.document.write(html);
  win.document.close();
  win.focus();
  setTimeout(() => {
    try {
      win.print();
    } catch {}
  }, 300);
}

/**
 * Registers the document copy in Document Control, stamps its authoritative revisioned `docRef`,
 * and triggers native print via iframe.
 */
export async function issueAndPrintDocument(options: {
  descriptor: IssueDocumentDescriptor;
  generateHtml: () => string;
  iframeId?: string;
  onIssued?: (issued: IssuedDocumentResult) => void;
}): Promise<IssuedDocumentResult> {
  const issued = await issueControlledDocumentRecord(options.descriptor, "PRINT");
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
    origin: typeof window !== "undefined" ? window.location.origin : "",
  };

  const rawHtml = options.generateHtml();
  const stampedHtml = stampControlledPrintHtml(rawHtml, stampMeta);
  options.onIssued?.(issued);
  printHtmlViaIframe(stampedHtml, options.iframeId);
  return issued;
}
