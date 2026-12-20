"use client";

import React, { useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { downloadReportPdf } from "@/lib/shared/pdf-export";
import { IssueDocumentDescriptor } from "@/lib/document-control/document-registry";
import { issueControlledDocumentRecord } from "@/lib/document-control/client-issue";
import { stampControlledPrintHtml } from "@/lib/document-control/html-stamp";

interface DownloadPdfButtonProps {
  getHtml: () => string;
  fileName: string;
  title: string;
  label?: string;
  className?: string;
  documentMeta?: IssueDocumentDescriptor;
  onIssued?: (docRef: string) => void;
}

/**
 * Unified "Save PDF" button for all ERP Print Preview modals.
 * Registers an authoritative Document Control revision when `documentMeta` is present,
 * renders an unbroken A4 PDF using the exact `docRef` filename, and downloads/saves cleanly.
 */
export function DownloadPdfButton({
  getHtml,
  fileName,
  title,
  label = "Save PDF",
  className,
  documentMeta,
  onIssued,
}: DownloadPdfButtonProps) {
  const [isDownloading, setIsDownloading] = useState(false);

  const handleClick = async () => {
    if (isDownloading) return;
    setIsDownloading(true);
    try {
      let resolvedFileName = fileName;
      let resolvedGetHtml = getHtml;

      if (documentMeta) {
        const rawHtml = getHtml();
        const issued = await issueControlledDocumentRecord(
          documentMeta,
          "PDF_DOWNLOAD",
          rawHtml
        );
        resolvedFileName = issued.docRef;

        const stampMeta = {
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
        resolvedGetHtml = () => stampControlledPrintHtml(rawHtml, stampMeta);
        onIssued?.(issued.docRef);
      }

      await downloadReportPdf({
        getHtml: resolvedGetHtml,
        fileName: resolvedFileName,
        title,
      });
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to save report as PDF"
      );
    } finally {
      setIsDownloading(false);
    }
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={isDownloading}
      title="Download / Save A4 PDF"
      className={
        className ||
        "inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white transition-colors shadow-xs cursor-pointer"
      }
    >
      {isDownloading ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
      ) : (
        <Download className="h-3.5 w-3.5 shrink-0" />
      )}
      <span>{isDownloading ? "Saving PDF..." : label}</span>
    </button>
  );
}
