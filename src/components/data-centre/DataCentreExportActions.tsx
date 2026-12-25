"use client";

import React, { useMemo, useState } from "react";
import { FileSpreadsheet, Printer, X } from "lucide-react";
import { toast } from "sonner";
import {
  buildDataCentreBaseRef,
  DataCentreExportConfig,
  generateDataCentreExcel,
  generateDataCentrePrintHtml,
} from "@/lib/data-centre/export-print";
import { DownloadPdfButton } from "@/components/shared/DownloadPdfButton";
import { issueAndPrintDocument } from "@/lib/document-control/client-issue";
import { IssueDocumentDescriptor } from "@/lib/document-control/document-registry";

interface DataCentreExportActionsProps<T = any> {
  getConfig: () => DataCentreExportConfig<T>;
  /** Optional specialized Excel exporter (e.g. dual-block Tapeline Excel). */
  onCustomExcelExport?: () => void;
  disabled?: boolean;
  compact?: boolean;
}

/**
 * Shared Data Centre action strip providing Print Preview, Controlled A4 PDF Download,
 * and formatted Excel (.xlsx) export for any Data Centre sub-module.
 */
export function DataCentreExportActions<T = any>({
  getConfig,
  onCustomExcelExport,
  disabled = false,
  compact = false,
}: DataCentreExportActionsProps<T>) {
  const [previewOpen, setPreviewOpen] = useState(false);
  const [printing, setPrinting] = useState(false);

  const previewConfig = useMemo(
    () => (previewOpen ? getConfig() : null),
    [previewOpen, getConfig]
  );

  const handleExportExcel = () => {
    try {
      if (onCustomExcelExport) {
        onCustomExcelExport();
        return;
      }
      const cfg = getConfig();
      const file = generateDataCentreExcel(cfg);
      toast.success(`Exported ${cfg.rows.length} rows to ${file}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to export Excel");
    }
  };

  const buildDocumentMeta = (cfg: DataCentreExportConfig<T>): IssueDocumentDescriptor => {
    const today = new Date().toISOString().slice(0, 10);
    const baseRef = buildDataCentreBaseRef(cfg.moduleKey, today);
    return {
      baseRef,
      sourceModule: "DATA_CENTRE",
      docType: "DATA_CENTRE_MASTER",
      title: cfg.title,
      businessDate: today,
      referenceTag: cfg.moduleKey,
      sourceUrl:
        typeof window !== "undefined" ? window.location.pathname : undefined,
      summarySnapshot: {
        rows: cfg.rows.length,
        ...(cfg.filtersSummary ? { filter: cfg.filtersSummary } : {}),
      },
    };
  };

  const handlePrint = async () => {
    if (!previewConfig || printing) return;
    setPrinting(true);
    try {
      const issued = await issueAndPrintDocument({
        descriptor: buildDocumentMeta(previewConfig),
        generateHtml: () => generateDataCentrePrintHtml(previewConfig),
        iframeId: `dc-print-${previewConfig.moduleKey.toLowerCase()}`,
      });
      toast.success(`Prepared print copy (${issued.docRef})`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Print failed");
    } finally {
      setPrinting(false);
    }
  };

  const btnPadding = compact ? "px-2.5 py-1.5" : "px-3 py-2";

  return (
    <>
      <div className="inline-flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => setPreviewOpen(true)}
          disabled={disabled}
          className={`inline-flex items-center gap-1.5 ${btnPadding} rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer`}
          title="Print preview & Download A4 PDF"
        >
          <Printer className="h-3.5 w-3.5 text-slate-600" />
          <span>Print / PDF</span>
        </button>

        <button
          type="button"
          onClick={handleExportExcel}
          disabled={disabled}
          className={`inline-flex items-center gap-1.5 ${btnPadding} rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer`}
          title="Download formatted Excel (.xlsx)"
        >
          <FileSpreadsheet className="h-3.5 w-3.5 text-slate-600" />
          <span>Excel</span>
        </button>
      </div>

      {previewOpen && previewConfig && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-3 md:p-6">
          <div className="bg-white rounded-xl border border-slate-200 shadow-2xl w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden">
            {/* Modal Toolbar */}
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-900 truncate">
                  {previewConfig.title} — Print & PDF Preview
                </div>
                <div className="text-[11px] text-slate-500 font-mono">
                  {buildDataCentreBaseRef(previewConfig.moduleKey)} • {previewConfig.rows.length} rows
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportExcel}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 cursor-pointer"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  <span>Export .xlsx</span>
                </button>

                <DownloadPdfButton
                  getHtml={() => generateDataCentrePrintHtml(previewConfig)}
                  fileName={buildDataCentreBaseRef(previewConfig.moduleKey)}
                  title={previewConfig.title}
                  documentMeta={buildDocumentMeta(previewConfig)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-800 cursor-pointer"
                />

                <button
                  type="button"
                  onClick={handlePrint}
                  disabled={printing}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 hover:bg-slate-800 text-white cursor-pointer disabled:opacity-60"
                >
                  <Printer className="h-3.5 w-3.5" />
                  <span>{printing ? "Preparing..." : "Print Sheet"}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setPreviewOpen(false)}
                  className="p-1.5 rounded-lg hover:bg-slate-200 text-slate-500 cursor-pointer"
                  aria-label="Close print preview"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Sheet Preview Canvas */}
            <div className="flex-1 overflow-auto bg-slate-100 p-4 md:p-6">
              <div className="bg-white border border-slate-300 shadow-sm mx-auto max-w-[1100px] p-5 md:p-7 space-y-4">
                <div className="border-b border-slate-900 pb-3 flex items-center justify-between gap-4">
                  <div>
                    <div className="text-base font-black uppercase tracking-wide text-slate-900">
                      Flexicom Industries Pvt. Ltd.
                    </div>
                    <div className="text-xs text-slate-500">
                      {previewConfig.subtitle || previewConfig.title}
                    </div>
                  </div>
                  <div className="text-right font-mono text-[11px] text-slate-600">
                    <div>Doc: {buildDataCentreBaseRef(previewConfig.moduleKey)}</div>
                    <div>Rows: {previewConfig.rows.length}</div>
                  </div>
                </div>

                {previewConfig.summaryStats && previewConfig.summaryStats.length > 0 && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {previewConfig.summaryStats.map((s) => (
                      <div
                        key={s.label}
                        className="border border-slate-200 bg-slate-50 rounded-md px-3 py-2 text-center"
                      >
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                          {s.label}
                        </div>
                        <div className="text-sm font-bold font-mono text-slate-900 mt-0.5">
                          {s.value}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="overflow-x-auto border border-slate-200 rounded-md">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-100 border-b border-slate-300 text-[10px] font-bold uppercase tracking-wider text-slate-700">
                        <th className="py-2 px-2.5 text-center w-10 border-r border-slate-200">#</th>
                        {previewConfig.columns.map((col) => (
                          <th
                            key={col.key}
                            className={`py-2 px-2.5 border-r border-slate-200 last:border-r-0 ${
                              col.align === "right"
                                ? "text-right"
                                : col.align === "center"
                                ? "text-center"
                                : "text-left"
                            }`}
                          >
                            {col.label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {previewConfig.rows.map((row, idx) => (
                        <tr key={idx} className="even:bg-slate-50/50">
                          <td className="py-1.5 px-2.5 text-center font-mono text-slate-500 border-r border-slate-100">
                            {idx + 1}
                          </td>
                          {previewConfig.columns.map((col) => {
                            const raw = col.getValue(row, idx);
                            const text =
                              raw === null || raw === undefined || raw === ""
                                ? "—"
                                : String(raw);
                            return (
                              <td
                                key={col.key}
                                className={`py-1.5 px-2.5 text-slate-800 border-r border-slate-100 last:border-r-0 ${
                                  col.align === "right"
                                    ? "text-right font-mono"
                                    : col.align === "center"
                                    ? "text-center"
                                    : "text-left"
                                }`}
                              >
                                {text}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
