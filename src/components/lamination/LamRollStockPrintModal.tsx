"use client";

import React from "react";
import { X, Printer, FileSpreadsheet, Layers } from "lucide-react";
import { LamRollStockItem, LamRollStockSummary } from "@/lib/lamination/lam-roll-stock-types";
import { exportLamRollStockExcel } from "@/lib/lamination/lam-roll-stock-export";
import { generateLamRollStockHtml } from "@/lib/lamination/print-lam-roll-stock";
import { DownloadPdfButton } from "@/components/shared/DownloadPdfButton";
import { issueAndPrintDocument } from "@/lib/document-control/client-issue";
import { IssueDocumentDescriptor } from "@/lib/document-control/document-registry";

interface LamRollStockPrintModalProps {
  open: boolean;
  onClose: () => void;
  rolls: LamRollStockItem[];
  summary: LamRollStockSummary;
  filterLabel?: string;
}

function fmtSigned(val: number): string {
  const f = val.toFixed(1);
  return val > 0 ? `+${f}` : f;
}

export function LamRollStockPrintModal({
  open,
  onClose,
  rolls,
  summary,
  filterLabel = "All Laminated Floor Stock",
}: LamRollStockPrintModalProps) {
  if (!open) return null;

  const isoDate = new Date().toISOString().slice(0, 10);
  const docDate = isoDate.replace(/[^a-zA-Z0-9]/g, "");
  const docRef = `LAM-STK-${docDate}`;
  const genTimestamp = new Date().toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });

  const documentMeta: IssueDocumentDescriptor = {
    baseRef: docRef,
    sourceModule: "LAMINATION",
    docType: "LAM_ROLL_STOCK",
    title: `Lam Roll Stock (${rolls.length} Rolls)`,
    businessDate: isoDate,
    referenceTag: `${rolls.length} Rolls`,
    sourceUrl: "/dashboard/production/lamination/roll-stock",
    summarySnapshot: {
      filterLabel,
      rollCount: rolls.length,
      totalOutputMeters: summary.totalOutputMeters,
      totalOutputWeightKg: summary.totalOutputWeightKg,
    },
  };

  const handlePrint = () => {
    void issueAndPrintDocument({
      descriptor: documentMeta,
      generateHtml: () => generateLamRollStockHtml({ rolls, summary, filterLabel }),
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-slate-950/75 backdrop-blur-xs overflow-y-auto animate-in fade-in duration-150">
      <div className="bg-white rounded-xl shadow-2xl border border-slate-300 w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Top Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 bg-slate-900 text-white border-b border-slate-800 shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-white/10 text-white rounded-lg">
              <Layers className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm sm:text-base font-bold text-white tracking-tight">
                  Lam Roll Stock Print Preview
                </h2>
                <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-sm border bg-emerald-900/40 text-emerald-300 border-emerald-500/40">
                  {rolls.length} Laminated Rolls
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Scope: {filterLabel} • Ref: {docRef} • {genTimestamp}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <DownloadPdfButton
              getHtml={() => generateLamRollStockHtml({ rolls, summary, filterLabel })}
              fileName={docRef}
              title={`Lam Roll Stock (${rolls.length} Rolls)`}
              documentMeta={documentMeta}
            />
            <button
              onClick={() => exportLamRollStockExcel({ rolls, summary, filterLabel })}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white transition-all inline-flex items-center gap-1.5 shadow-sm cursor-pointer"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              <span>Export Excel</span>
            </button>
            <button
              onClick={handlePrint}
              className="px-4 py-1.5 text-xs font-bold rounded-lg bg-white hover:bg-slate-100 text-slate-900 transition-all inline-flex items-center gap-1.5 shadow-sm cursor-pointer"
            >
              <Printer className="h-3.5 w-3.5 text-slate-900" />
              <span>Print Sheet</span>
            </button>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white transition-all cursor-pointer ml-1"
              title="Close Preview"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Preview Canvas */}
        <div className="flex-1 overflow-auto p-4 sm:p-6 bg-slate-100/80">
          <div className="max-w-[1240px] mx-auto bg-white rounded-xl shadow-lg border border-slate-200 p-6 font-sans text-slate-900 space-y-5">
            <div className="border-b-2 border-slate-900 pb-3 flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/logo.png"
                  alt="Flexicom Logo"
                  className="h-10 w-auto object-contain"
                  onError={(e) => {
                    (e.target as HTMLElement).style.display = "none";
                  }}
                />
                <div>
                  <div className="text-base font-extrabold uppercase text-slate-950">
                    Flexicom Industries Pvt. Limited
                  </div>
                  <div className="text-xs font-bold text-sky-700 uppercase">
                    Lamination Division — Lam Roll Stock Report
                  </div>
                </div>
              </div>
              <div className="text-right text-xs text-slate-600">
                <div>Doc Ref: <strong className="text-slate-900">{docRef}</strong></div>
                <div>Scope: <strong className="text-slate-900">{filterLabel}</strong></div>
                <div>Generated: <strong className="text-slate-900">{genTimestamp}</strong></div>
              </div>
            </div>

            {/* Quality Summary Table */}
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 mb-2">
                Quality-Wise Laminated Stock Breakdown
              </h3>
              <div className="overflow-x-auto border border-slate-300 rounded-lg">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-100 text-slate-800 border-b border-slate-300">
                      <th className="p-2 text-center w-10">#</th>
                      <th className="p-2 text-left">Quality</th>
                      <th className="p-2 text-center">Rolls</th>
                      <th className="p-2 text-right">Input Wt (kg)</th>
                      <th className="p-2 text-right">Output Mtr</th>
                      <th className="p-2 text-right">Output Wt (kg)</th>
                      <th className="p-2 text-right">Wt Diff (kg)</th>
                      <th className="p-2 text-right">Avg Out</th>
                      <th className="p-2 text-right">Coating</th>
                      <th className="p-2 text-center">Share %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {summary.qualityBreakdown.map((q, idx) => (
                      <tr key={q.quality} className={idx % 2 === 1 ? "bg-slate-50/70" : "bg-white"}>
                        <td className="p-2 text-center text-slate-500 font-semibold">{idx + 1}</td>
                        <td className="p-2 font-bold text-slate-900">{q.quality}</td>
                        <td className="p-2 text-center font-mono font-bold">{q.rollsCount}</td>
                        <td className="p-2 text-right font-mono text-slate-600">{q.totalInputWeightKg.toFixed(1)}</td>
                        <td className="p-2 text-right font-mono font-bold text-sky-700">{q.totalOutputMeters.toLocaleString()}</td>
                        <td className="p-2 text-right font-mono font-bold text-slate-900">{q.totalOutputWeightKg.toFixed(1)}</td>
                        <td className={`p-2 text-right font-mono font-bold ${q.totalWeightDiffKg >= 0 ? "text-teal-700" : "text-amber-700"}`}>
                          {fmtSigned(q.totalWeightDiffKg)}
                        </td>
                        <td className="p-2 text-right font-mono text-purple-700">{q.avgWeightOutPerMeter.toFixed(1)}</td>
                        <td className="p-2 text-right font-mono font-bold text-emerald-700">{q.avgCoating.toFixed(1)}</td>
                        <td className="p-2 text-center font-mono text-sky-800">{q.percentageByWeight.toFixed(1)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Roll-Wise Table */}
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 mb-2">
                Roll-Wise Laminated Stock ({rolls.length} Rolls)
              </h3>
              <div className="overflow-x-auto border border-slate-300 rounded-lg">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-100 text-slate-800 border-b border-slate-300">
                      <th className="p-2 text-center w-10">#</th>
                      <th className="p-2 text-left">Roll No</th>
                      <th className="p-2 text-left">Quality</th>
                      <th className="p-2 text-center">Loom</th>
                      <th className="p-2 text-right">In Wt</th>
                      <th className="p-2 text-right">Out Mtr</th>
                      <th className="p-2 text-right">Out Wt</th>
                      <th className="p-2 text-right">Wt Diff</th>
                      <th className="p-2 text-right">Coating</th>
                      <th className="p-2 text-center">Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {rolls.map((r, idx) => (
                      <tr key={r.id} className={idx % 2 === 1 ? "bg-slate-50/70" : "bg-white"}>
                        <td className="p-2 text-center text-slate-500">{idx + 1}</td>
                        <td className="p-2 font-mono font-bold text-slate-900">{r.rollNumber}</td>
                        <td className="p-2 font-semibold text-slate-800">{r.quality}</td>
                        <td className="p-2 text-center font-mono text-sky-700">{r.loomNumber ? `#${r.loomNumber}` : "—"}</td>
                        <td className="p-2 text-right font-mono text-slate-600">{r.netWeightBefore.toFixed(1)}</td>
                        <td className="p-2 text-right font-mono font-bold text-sky-700">{r.productionMeter.toLocaleString()}</td>
                        <td className="p-2 text-right font-mono font-bold text-slate-900">{r.netWeightAfter.toFixed(1)}</td>
                        <td className={`p-2 text-right font-mono font-bold ${r.weightDiffKg >= 0 ? "text-teal-700" : "text-amber-700"}`}>
                          {fmtSigned(r.weightDiffKg)}
                        </td>
                        <td className="p-2 text-right font-mono font-bold text-emerald-700">{r.coating.toFixed(1)}</td>
                        <td className="p-2 text-center font-mono text-slate-600">{r.date}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
