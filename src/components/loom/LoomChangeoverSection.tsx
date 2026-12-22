"use client";

import React, { useState, useEffect, useCallback } from "react";
import { toast } from "sonner";
import {
  Search,
  RotateCcw,
  Printer,
  FileSpreadsheet,
  Layers,
  ArrowRight,
  CheckCircle2,
  X,
  Maximize2,
  Minimize2,
  Wrench,
  Timer,
} from "lucide-react";
import type { LoomChangeoverLogItem } from "@/app/api/production/loom/changeover/route";
import { exportLoomChangeoverExcel } from "@/lib/loom/loom-changeover-export";
import { generateLoomChangeoverHtml } from "@/lib/loom/print-loom-changeover";
import { issueAndPrintDocument } from "@/lib/document-control/client-issue";
import { LOOM_BREAKDOWN_REASONS } from "@/lib/loom/loom-reading-types";
import { DEFAULT_TOTAL_FACTORY_LOOMS } from "@/lib/loom/loom-constants";
import { useProductionRealtime } from "@/hooks/useProductionRealtime";
import { RealtimeSyncBadge } from "@/components/production/RealtimeSyncBadge";

export function LoomChangeoverSection() {
  const [loading, setLoading] = useState(true);
  const [activeSubTab, setActiveSubTab] = useState<"CHANGEOVERS" | "BREAKDOWNS">("CHANGEOVERS");
  const [search, setSearch] = useState("");
  const [filterDate, setFilterDate] = useState("");
  const [filterShift, setFilterShift] = useState("ALL");
  const [filterReason, setFilterReason] = useState("ALL");
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    if (!isFullscreen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsFullscreen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isFullscreen]);

  const [logs, setLogs] = useState<LoomChangeoverLogItem[]>([]);
  const [breakdownLogs, setBreakdownLogs] = useState<LoomChangeoverLogItem[]>([]);
  const [kpis, setKpis] = useState({
    totalLogs: 0,
    breakdownCount: 0,
    totalDowntimeMinutes: 0,
    totalBreakdownMinutes: 0,
    totalDowntimeHours: 0,
    avgDowntimeMinutes: 0,
    uniqueLoomsCount: 0,
    uniqueBreakdownLoomsCount: 0,
    factoryTotalLooms: DEFAULT_TOTAL_FACTORY_LOOMS,
  });

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (search) params.set("search", search);
      if (filterDate) params.set("date", filterDate);
      if (filterShift !== "ALL") params.set("shift", filterShift);
      if (filterReason !== "ALL") params.set("reason", filterReason);
      params.set("_t", String(Date.now()));

      const res = await fetch(`/api/production/loom/changeover?${params.toString()}`, {
        cache: "no-store",
        headers: {
          Pragma: "no-cache",
          "Cache-Control": "no-cache",
        },
      });

      if (!res.ok) throw new Error("Failed to load Loom Changeover & Breakdown logs");
      const json = await res.json();
      setLogs(json.logs || []);
      setBreakdownLogs(json.breakdownLogs || []);
      if (json.kpis) setKpis(json.kpis);
    } catch {
      toast.error("Failed to load Loom Changeover & Breakdown logs");
    } finally {
      setLoading(false);
    }
  }, [search, filterDate, filterShift, filterReason]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  useEffect(() => {
    const handleVisibilityOrFocus = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        fetchData();
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityOrFocus);
    window.addEventListener("focus", handleVisibilityOrFocus);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
      window.removeEventListener("focus", handleVisibilityOrFocus);
    };
  }, [fetchData]);

  const realtime = useProductionRealtime({
    module: "loom",
    sheet: "changeover",
    onSync: (event) => {
      if (event?.clientId && event.clientId === realtime.clientId) return;
      fetchData();
    },
  });

  // Also refresh automatically whenever 2-Hours Reading Sheet auto-saves a Change Over or Breakdown
  useProductionRealtime({
    module: "loom",
    sheet: "reading-sheet",
    onSync: (event) => {
      if (event?.clientId && event.clientId === realtime.clientId) return;
      fetchData();
    },
  });

  const handleExportExcel = () => {
    exportLoomChangeoverExcel({
      logs,
      breakdownLogs,
      kpis,
      filterDate,
      filterShift: filterShift === "ALL" ? "" : filterShift,
      searchQuery: search,
    });
  };

  const handlePrint = () => {
    const isoDate = filterDate || new Date().toISOString().slice(0, 10);
    const docDate = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    const shiftFilter = filterShift === "ALL" ? "" : filterShift;
    const baseRef = `LM-CO-LOG-${docDate}`;

    void issueAndPrintDocument({
      descriptor: {
        baseRef,
        sourceModule: "LOOM",
        docType: "LOOM_CHANGEOVER",
        title: `Loom Changeover & Breakdown Log (${isoDate})`,
        businessDate: isoDate,
        shiftName: shiftFilter || "All Shifts",
        referenceTag: `${logs.length} Logs`,
        sourceUrl: "/dashboard/production/loom?tab=changeover",
        summarySnapshot: {
          activeSubTab,
          filterDate: filterDate || "All",
          filterShift: filterShift || "ALL",
          logCount: logs.length,
          breakdownCount: breakdownLogs.length,
        },
      },
      generateHtml: () =>
        generateLoomChangeoverHtml({
          logs,
          breakdownLogs,
          kpis,
          filterDate,
          filterShift: shiftFilter,
        }),
    });
  };

  const handleSetQuickDate = (type: "ALL" | "TODAY") => {
    setFilterDate(type === "TODAY" ? new Date().toISOString().slice(0, 10) : "");
  };

  const activeRows = activeSubTab === "CHANGEOVERS" ? logs : breakdownLogs;

  return (
    <div className="space-y-5">
      {/* Header & Sub-Tabs Bar */}
      <div className="bg-white border border-slate-200/80 rounded-2xl p-4 sm:p-5 shadow-2xs space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-xl bg-amber-50 border border-amber-200/60 flex items-center justify-center text-amber-700 shrink-0">
              <Layers className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-extrabold text-slate-900 tracking-tight">
                Changeover &amp; Breakdown Logs
              </h1>
              <p className="text-xs text-slate-500">
                Auto-logged from completed 2-Hour Reading Sheet entries
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <RealtimeSyncBadge
              isConnected={realtime.isConnected}
              lastUpdatedBy={realtime.lastUpdatedBy}
              lastUpdatedAt={realtime.lastUpdatedAt}
              lastAction={realtime.lastAction}
              isSelfUpdate={realtime.isSelfUpdate}
            />

            <button
              onClick={handleExportExcel}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200/80 rounded-xl transition-all cursor-pointer"
              title="Export Changeover & Breakdown Logs to Excel"
            >
              <FileSpreadsheet className="h-4 w-4 text-emerald-700" />
              <span>Excel Export</span>
            </button>

            <button
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-xl transition-all cursor-pointer"
              title="Print Changeover & Breakdown Report"
            >
              <Printer className="h-4 w-4 text-slate-700" />
              <span>Print Report</span>
            </button>

            <button
              onClick={fetchData}
              disabled={loading}
              className="p-2 text-slate-600 hover:text-slate-900 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-xl transition-all cursor-pointer"
              title="Refresh Data"
            >
              <RotateCcw className={`h-4 w-4 ${loading ? "animate-spin text-slate-400" : ""}`} />
            </button>
          </div>
        </div>

        {/* Sub-Tabs Strip */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
          <div className="inline-flex p-1 bg-slate-100 rounded-xl border border-slate-200">
            <button
              type="button"
              onClick={() => setActiveSubTab("CHANGEOVERS")}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                activeSubTab === "CHANGEOVERS"
                  ? "bg-white text-slate-900 shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
              <span>Changeovers Done</span>
              <span className="px-1.5 py-0.5 text-[10px] font-mono rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200">
                {logs.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveSubTab("BREAKDOWNS")}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                activeSubTab === "BREAKDOWNS"
                  ? "bg-white text-slate-900 shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Wrench className="h-3.5 w-3.5 text-amber-600" />
              <span>Breakdowns (with Time)</span>
              <span className="px-1.5 py-0.5 text-[10px] font-mono rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                {breakdownLogs.length}
              </span>
            </button>
          </div>

          {/* Filter Strip */}
          <div className="flex flex-wrap items-center gap-2 flex-1 justify-end min-w-[260px]">
            <div className="relative flex-1 min-w-[180px] max-w-xs">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search loom #, quality, reason..."
                className="w-full pl-9 pr-7 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-xl outline-none focus:bg-white focus:border-slate-800 transition-all placeholder:text-slate-400"
              />
              {search && (
                <button
                  onClick={() => setSearch("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <input
              type="date"
              value={filterDate}
              onChange={(e) => setFilterDate(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-xl outline-none focus:bg-white focus:border-slate-800 text-slate-700 font-medium"
            />
            <div className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-50 text-[11px] font-medium">
              <button
                onClick={() => handleSetQuickDate("ALL")}
                className={`px-2 py-0.5 rounded-md transition-all cursor-pointer ${
                  !filterDate ? "bg-white font-bold text-slate-900 shadow-2xs" : "text-slate-500 hover:text-slate-800"
                }`}
              >
                All
              </button>
              <button
                onClick={() => handleSetQuickDate("TODAY")}
                className={`px-2 py-0.5 rounded-md transition-all cursor-pointer ${
                  filterDate === new Date().toISOString().slice(0, 10)
                    ? "bg-white font-bold text-slate-900 shadow-2xs"
                    : "text-slate-500 hover:text-slate-800"
                }`}
              >
                Today
              </button>
            </div>

            <select
              value={filterShift}
              onChange={(e) => setFilterShift(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-xl outline-none focus:bg-white focus:border-slate-800 text-slate-700 font-medium"
            >
              <option value="ALL">All Shifts</option>
              <option value="DAY">Day Shift</option>
              <option value="NIGHT">Night Shift</option>
            </select>

            {activeSubTab === "BREAKDOWNS" && (
              <select
                value={filterReason}
                onChange={(e) => setFilterReason(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-xl outline-none focus:bg-white focus:border-slate-800 text-slate-700 font-medium"
              >
                <option value="ALL">All Reasons</option>
                {LOOM_BREAKDOWN_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs">
          <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">
            Changeovers Done
          </div>
          <div className="text-2xl font-black font-mono text-emerald-700">
            {kpis.totalLogs}
          </div>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs">
          <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">
            Breakdowns Recorded
          </div>
          <div className="text-2xl font-black font-mono text-slate-900">
            {kpis.breakdownCount}
          </div>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs">
          <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1 flex items-center justify-between">
            <span>Total Breakdown Time</span>
            <Timer className="h-3.5 w-3.5 text-amber-600" />
          </div>
          <div className="text-2xl font-black font-mono text-amber-700">
            {kpis.totalBreakdownMinutes}{" "}
            <span className="text-xs font-semibold text-slate-400">
              mins ({kpis.totalDowntimeHours}h)
            </span>
          </div>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs">
          <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">
            Avg C/O Time
          </div>
          <div className="text-2xl font-black font-mono text-sky-700">
            {kpis.avgDowntimeMinutes}{" "}
            <span className="text-xs font-semibold text-slate-400">mins / C/O</span>
          </div>
        </div>
      </div>

      {/* Desktop Log Table */}
      <div
        className={`hidden md:block bg-white border border-slate-200/80 rounded-2xl shadow-2xs overflow-hidden ${
          isFullscreen
            ? "fixed inset-0 z-50 rounded-none border-0 p-6 flex flex-col bg-background h-screen w-screen"
            : ""
        }`}
      >
        <div className="p-3 border-b border-slate-100 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIsFullscreen((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-lg border bg-white hover:bg-slate-50 text-slate-700 transition-colors cursor-pointer shadow-2xs"
              title={isFullscreen ? "Collapse (Esc)" : "Expand to Fullscreen"}
            >
              {isFullscreen ? (
                <>
                  <Minimize2 className="h-3.5 w-3.5" />
                  <span>Collapse</span>
                </>
              ) : (
                <>
                  <Maximize2 className="h-3.5 w-3.5" />
                  <span>Expand</span>
                </>
              )}
            </button>
            <span className="text-xs font-bold text-slate-800">
              {activeSubTab === "CHANGEOVERS"
                ? "Completed Changeover Log (From 2-Hours Reading Sheet)"
                : "Machine Breakdowns & Downtime Log"}
            </span>
          </div>
          <span className="text-xs text-slate-400 font-medium">
            {activeRows.length} record(s)
          </span>
        </div>

        <div className={isFullscreen ? "overflow-auto flex-1" : "overflow-x-auto"}>
          {activeSubTab === "CHANGEOVERS" ? (
            <table className="w-full text-left text-xs border-collapse min-w-[960px]">
              <thead>
                <tr className="bg-slate-50/80 border-b border-slate-200 text-slate-600 font-bold uppercase text-[10.5px]">
                  <th className="py-3 px-3 text-center w-12 border-r border-slate-100">#</th>
                  <th className="py-3 px-3 text-center w-28 border-r border-slate-100">Date</th>
                  <th className="py-3 px-3 text-center w-24 border-r border-slate-100">Shift</th>
                  <th className="py-3 px-3 text-center w-20 border-r border-slate-100">Loom #</th>
                  <th className="py-3 px-3.5 w-36 border-r border-slate-100">Operator</th>
                  <th className="py-3 px-4 w-44 border-r border-slate-100">From Quality</th>
                  <th className="py-3 px-2 text-center w-8 border-r border-slate-100"></th>
                  <th className="py-3 px-4 w-48 border-r border-slate-100 bg-amber-50/40">
                    To Quality (Done)
                  </th>
                  <th className="py-3 px-3 text-right w-28 border-r border-slate-100">
                    C/O Time
                  </th>
                  <th className="py-3 px-3 text-center w-28 border-r border-slate-100">Status</th>
                  <th className="py-3 px-3.5 min-w-[140px]">Remarks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={11} className="py-14 text-center text-slate-400">
                      Loading completed changeover logs...
                    </td>
                  </tr>
                ) : logs.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="py-12 text-center text-slate-500">
                      No completed changeovers recorded yet. Select Breakdown Reason = &quot;Change Over&quot; and Target Quality in the 2 Hours Reading Sheet.
                    </td>
                  </tr>
                ) : (
                  logs.map((item, idx) => (
                    <tr key={item.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-2.5 px-3 text-center font-mono text-[11px] text-slate-400 border-r border-slate-100">
                        {idx + 1}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono font-medium text-slate-700 border-r border-slate-100">
                        {item.date}
                      </td>
                      <td className="py-2.5 px-3 text-center border-r border-slate-100">
                        <span className="inline-block px-2 py-0.5 rounded text-[10.5px] font-bold bg-slate-100 text-slate-700">
                          {item.shiftName}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-center font-bold font-mono text-slate-900 border-r border-slate-100">
                        #{item.loomNumber}
                      </td>
                      <td className="py-2.5 px-3.5 font-medium text-slate-800 border-r border-slate-100">
                        {item.operatorName}
                      </td>
                      <td className="py-2.5 px-4 border-r border-slate-100">
                        <span className="inline-block px-2 py-0.5 rounded text-xs font-mono font-semibold text-slate-700 bg-slate-100 border border-slate-200">
                          {item.fromQuality}
                        </span>
                      </td>
                      <td className="py-2.5 px-2 text-center text-slate-400 border-r border-slate-100">
                        <ArrowRight className="h-3.5 w-3.5 inline" />
                      </td>
                      <td className="py-2.5 px-4 border-r border-slate-100 bg-emerald-50/30">
                        <span className="inline-block px-2 py-0.5 rounded text-xs font-mono font-bold text-emerald-900 bg-emerald-50 border border-emerald-200">
                          {item.toQuality}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-amber-800 border-r border-slate-100">
                        {item.downtimeMinutes > 0 ? `${item.downtimeMinutes} mins` : "—"}
                      </td>
                      <td className="py-2.5 px-3 text-center border-r border-slate-100">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          <CheckCircle2 className="h-3 w-3" />
                          DONE
                        </span>
                      </td>
                      <td className="py-2.5 px-3.5 text-slate-600">{item.remarks || "—"}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-left text-xs border-collapse min-w-[920px]">
              <thead>
                <tr className="bg-slate-50/80 border-b border-slate-200 text-slate-600 font-bold uppercase text-[10.5px]">
                  <th className="py-3 px-3 text-center w-12 border-r border-slate-100">#</th>
                  <th className="py-3 px-3 text-center w-28 border-r border-slate-100">Date</th>
                  <th className="py-3 px-3 text-center w-24 border-r border-slate-100">Shift</th>
                  <th className="py-3 px-3 text-center w-20 border-r border-slate-100">Loom #</th>
                  <th className="py-3 px-3.5 w-36 border-r border-slate-100">Operator</th>
                  <th className="py-3 px-4 w-44 border-r border-slate-100">Quality</th>
                  <th className="py-3 px-4 w-44 border-r border-slate-100 bg-amber-50/40">
                    Breakdown Reason
                  </th>
                  <th className="py-3 px-3 text-right w-32 border-r border-slate-100 bg-amber-50/60">
                    Breakdown Time
                  </th>
                  <th className="py-3 px-3.5 min-w-[160px]">Remarks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={9} className="py-14 text-center text-slate-400">
                      Loading breakdown records...
                    </td>
                  </tr>
                ) : breakdownLogs.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-12 text-center text-slate-500">
                      No breakdowns recorded for the selected filters.
                    </td>
                  </tr>
                ) : (
                  breakdownLogs.map((item, idx) => (
                    <tr key={item.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-2.5 px-3 text-center font-mono text-[11px] text-slate-400 border-r border-slate-100">
                        {idx + 1}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono font-medium text-slate-700 border-r border-slate-100">
                        {item.date}
                      </td>
                      <td className="py-2.5 px-3 text-center border-r border-slate-100">
                        <span className="inline-block px-2 py-0.5 rounded text-[10.5px] font-bold bg-slate-100 text-slate-700">
                          {item.shiftName}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-center font-bold font-mono text-slate-900 border-r border-slate-100">
                        #{item.loomNumber}
                      </td>
                      <td className="py-2.5 px-3.5 font-medium text-slate-800 border-r border-slate-100">
                        {item.operatorName}
                      </td>
                      <td className="py-2.5 px-4 font-mono font-semibold text-slate-700 border-r border-slate-100">
                        {item.fromQuality}
                        {item.toQuality && item.toQuality !== "—" ? ` → ${item.toQuality}` : ""}
                      </td>
                      <td className="py-2.5 px-4 border-r border-slate-100 bg-amber-50/20">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-[11px] font-bold border ${
                            item.breakdownReason === "Change Over"
                              ? "bg-sky-50 text-sky-800 border-sky-200"
                              : "bg-amber-50 text-amber-900 border-amber-200"
                          }`}
                        >
                          {item.breakdownReason}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-black text-amber-900 border-r border-slate-100 bg-amber-50/30">
                        {item.downtimeMinutes > 0 ? `${item.downtimeMinutes} mins` : "0 mins"}
                      </td>
                      <td className="py-2.5 px-3.5 text-slate-600">{item.remarks || "—"}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Mobile Cards View */}
      <div className="md:hidden space-y-2.5">
        {loading ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-xs text-slate-400">
            Loading records...
          </div>
        ) : activeRows.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-xs text-slate-500">
            No records found for selected filters.
          </div>
        ) : (
          activeRows.map((item) => (
            <div
              key={item.id}
              className="bg-white border border-slate-200/80 rounded-2xl p-3.5 shadow-2xs space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded-lg bg-slate-900 text-white font-mono font-bold text-xs">
                    #{item.loomNumber}
                  </span>
                  <span className="text-xs font-mono text-slate-600">{item.date}</span>
                  <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-700">
                    {item.shiftName}
                  </span>
                </div>
                <span className="px-2 py-0.5 rounded text-[10px] font-bold font-mono bg-amber-50 text-amber-800 border border-amber-200">
                  {item.downtimeMinutes > 0 ? `${item.downtimeMinutes}m` : "0m"}
                </span>
              </div>

              {activeSubTab === "CHANGEOVERS" ? (
                <div className="flex items-center gap-2 text-xs font-mono flex-wrap">
                  <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">
                    {item.fromQuality}
                  </span>
                  <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
                  <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-900 border border-emerald-200 font-bold">
                    {item.toQuality}
                  </span>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-amber-900 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                    {item.breakdownReason}
                  </span>
                  <span className="font-mono text-slate-600 truncate">{item.fromQuality}</span>
                </div>
              )}

              <div className="text-[11px] text-slate-500 flex items-center justify-between gap-2">
                <span>Operator: {item.operatorName}</span>
                {item.remarks && <span className="truncate">{item.remarks}</span>}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
