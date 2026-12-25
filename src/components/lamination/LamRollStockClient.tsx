"use client";

import React, { useState, useEffect, useCallback, useMemo } from "react";
import { toast } from "sonner";
import {
  Search,
  RefreshCw,
  Printer,
  FileSpreadsheet,
  Layers,
  Calendar,
  RotateCcw,
  Copy,
  Check,
  TrendingUp,
  Tag,
  X,
  SlidersHorizontal,
  Package,
  Maximize2,
  Minimize2,
} from "lucide-react";
import {
  LamRollStockItem,
  LamRollStockSummary,
  LamRollStockApiResponse,
} from "@/lib/lamination/lam-roll-stock-types";
import { exportLamRollStockExcel } from "@/lib/lamination/lam-roll-stock-export";
import { LamRollStockPrintModal } from "./LamRollStockPrintModal";
import { RecipeQualityBadge } from "../tape-plant/RecipeQualityBadge";
import { useProductionRealtime } from "@/hooks/useProductionRealtime";
import { RealtimeSyncBadge } from "@/components/production/RealtimeSyncBadge";

function fmtSignedKg(val: number): string {
  const f = val.toFixed(1);
  return val > 0 ? `+${f}` : f;
}

export function LamRollStockClient() {
  const [loading, setLoading] = useState(true);
  const [rolls, setRolls] = useState<LamRollStockItem[]>([]);
  const [summary, setSummary] = useState<LamRollStockSummary>({
    totalRolls: 0,
    totalInputMeters: 0,
    totalOutputMeters: 0,
    totalInputWeightKg: 0,
    totalOutputWeightKg: 0,
    totalWeightDiffKg: 0,
    averageWeightOutPerMeter: 0,
    avgCoating: 0,
    uniqueQualitiesCount: 0,
    uniqueLoomsCount: 0,
    qualityBreakdown: [],
  });

  const [availableQualities, setAvailableQualities] = useState<Array<{ code: string }>>([]);
  const [availableShifts, setAvailableShifts] = useState<Array<{ id: string; name: string }>>([]);
  const [availableLooms, setAvailableLooms] = useState<number[]>([]);

  // View Toggle: Roll-Wise vs Quality-Wise
  const [viewMode, setViewMode] = useState<"roll" | "quality">("roll");

  // Filters
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [selectedQuality, setSelectedQuality] = useState<string>("ALL");
  const [selectedShift, setSelectedShift] = useState<string>("ALL");
  const [selectedLoom, setSelectedLoom] = useState<string>("ALL");
  const [datePreset, setDatePreset] = useState<"ALL" | "TODAY" | "7DAYS" | "30DAYS">("ALL");
  const [dateFrom, setDateFrom] = useState<string>("");
  const [dateTo, setDateTo] = useState<string>("");

  const [copiedRoll, setCopiedRoll] = useState<string | null>(null);
  const [printModalOpen, setPrintModalOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 250);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (!isFullscreen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsFullscreen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isFullscreen]);

  const fetchStockData = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (debouncedSearch.trim()) params.append("search", debouncedSearch.trim());
      if (selectedQuality !== "ALL") params.append("quality", selectedQuality);
      if (selectedShift !== "ALL") params.append("shiftName", selectedShift);
      if (selectedLoom !== "ALL") params.append("loomNumber", selectedLoom);

      if (datePreset === "TODAY") {
        params.append("date", new Date().toISOString().slice(0, 10));
      } else if (datePreset === "7DAYS") {
        const d = new Date();
        d.setDate(d.getDate() - 7);
        params.append("dateFrom", d.toISOString().slice(0, 10));
        params.append("dateTo", new Date().toISOString().slice(0, 10));
      } else if (datePreset === "30DAYS") {
        const d = new Date();
        d.setDate(d.getDate() - 30);
        params.append("dateFrom", d.toISOString().slice(0, 10));
        params.append("dateTo", new Date().toISOString().slice(0, 10));
      } else if (dateFrom || dateTo) {
        if (dateFrom) params.append("dateFrom", dateFrom);
        if (dateTo) params.append("dateTo", dateTo);
      }

      const res = await fetch(`/api/production/lamination/roll-stock?${params.toString()}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Failed to load Lam Roll Stock");
      }

      const data: LamRollStockApiResponse = await res.json();
      setRolls(data.rolls || []);
      setSummary(data.summary);
      if (data.availableQualities) setAvailableQualities(data.availableQualities);
      if (data.availableShifts) setAvailableShifts(data.availableShifts);
      if (data.availableLooms) setAvailableLooms(data.availableLooms);
    } catch (err: any) {
      console.error("fetchLamStockData error:", err);
      toast.error(err.message || "Failed to fetch Lam Roll Stock");
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, selectedQuality, selectedShift, selectedLoom, datePreset, dateFrom, dateTo]);

  useEffect(() => {
    fetchStockData();
  }, [fetchStockData]);

  useEffect(() => {
    const handleVisibilityOrFocus = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        fetchStockData();
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityOrFocus);
    window.addEventListener("focus", handleVisibilityOrFocus);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
      window.removeEventListener("focus", handleVisibilityOrFocus);
    };
  }, [fetchStockData]);

  const realtime = useProductionRealtime({
    module: "lamination",
    sheet: "lam-roll-stock",
    onSync: (event) => {
      if (event?.clientId && event.clientId === realtime.clientId) return;
      fetchStockData();
    },
  });

  const handleCopyRoll = (rollNo: string) => {
    navigator.clipboard.writeText(rollNo);
    setCopiedRoll(rollNo);
    toast.success(`Copied "${rollNo}" to clipboard`);
    setTimeout(() => setCopiedRoll(null), 1800);
  };

  const handleResetFilters = () => {
    setSearch("");
    setSelectedQuality("ALL");
    setSelectedShift("ALL");
    setSelectedLoom("ALL");
    setDatePreset("ALL");
    setDateFrom("");
    setDateTo("");
  };

  const hasActiveFilters =
    Boolean(search) ||
    selectedQuality !== "ALL" ||
    selectedShift !== "ALL" ||
    selectedLoom !== "ALL" ||
    datePreset !== "ALL" ||
    Boolean(dateFrom) ||
    Boolean(dateTo);

  const filterLabel = useMemo(() => {
    const parts: string[] = [];
    if (selectedQuality !== "ALL") parts.push(`Quality: ${selectedQuality}`);
    if (selectedLoom !== "ALL") parts.push(`Loom #${selectedLoom}`);
    if (selectedShift !== "ALL") parts.push(`Shift: ${selectedShift}`);
    if (datePreset === "TODAY") parts.push("Today");
    else if (datePreset === "7DAYS") parts.push("Last 7 Days");
    else if (datePreset === "30DAYS") parts.push("Last 30 Days");
    else if (dateFrom || dateTo) parts.push(`Date: ${dateFrom || "..."} to ${dateTo || "..."}`);
    if (search) parts.push(`Search: "${search}"`);
    return parts.length > 0 ? parts.join(" • ") : "All Laminated Floor Stock";
  }, [selectedQuality, selectedLoom, selectedShift, datePreset, dateFrom, dateTo, search]);

  return (
    <div className="space-y-6">
      {/* =========================================================================
          DESKTOP VIEW
          ========================================================================= */}
      <div className="hidden md:block space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-5 rounded-xl border border-slate-200 shadow-xs">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-sky-50 text-sky-700 border border-sky-200/90 rounded-xl shadow-xs">
              <Layers className="h-6 w-6 text-sky-600" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-slate-900 tracking-tight">
                Lam Roll Stock
              </h1>
              <p className="text-xs text-slate-500">
                Laminated rolls inventory (auto-synced from Lamination Production Report)
              </p>
            </div>
          </div>

          <div className="flex items-center flex-wrap gap-2.5">
            <RealtimeSyncBadge
              isConnected={realtime.isConnected}
              lastUpdatedBy={realtime.lastUpdatedBy}
              lastUpdatedAt={realtime.lastUpdatedAt}
              lastAction={realtime.lastAction}
              isSelfUpdate={realtime.isSelfUpdate}
            />

            <button
              onClick={() => exportLamRollStockExcel({ rolls, summary, filterLabel })}
              disabled={rolls.length === 0}
              className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white transition-all shadow-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <FileSpreadsheet className="h-4 w-4" />
              <span>Export Excel</span>
            </button>

            <button
              onClick={() => setPrintModalOpen(true)}
              disabled={rolls.length === 0}
              className="px-3.5 py-2 text-xs font-bold rounded-lg bg-sky-600 hover:bg-sky-700 text-white transition-all shadow-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Printer className="h-4 w-4" />
              <span>Print Stock Sheet</span>
            </button>

            <button
              onClick={fetchStockData}
              disabled={loading}
              className="p-2 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg border border-slate-200 transition-all cursor-pointer disabled:opacity-50"
              title="Refresh Data"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>

        {/* KPI Cards */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                Laminated Rolls
              </span>
              <div className="p-1.5 rounded-lg bg-slate-100 text-slate-700">
                <Package className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-2xl sm:text-3xl font-black text-slate-900 font-mono tracking-tight">
                {summary.totalRolls.toLocaleString()}
              </span>
              <span className="text-xs font-bold text-slate-500 uppercase">Rolls</span>
            </div>
          </div>

          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                Output Length
              </span>
              <div className="p-1.5 rounded-lg bg-sky-50 text-sky-700">
                <TrendingUp className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-2xl sm:text-3xl font-black text-slate-900 font-mono tracking-tight">
                {summary.totalOutputMeters.toLocaleString()}
              </span>
              <span className="text-xs font-bold text-sky-700 uppercase">Meters</span>
            </div>
          </div>

          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                Laminated Net Wt
              </span>
              <div className="p-1.5 rounded-lg bg-emerald-50 text-emerald-700">
                <Tag className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-2xl sm:text-3xl font-black text-emerald-700 font-mono tracking-tight">
                {summary.totalOutputWeightKg.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
              </span>
              <span className="text-xs font-bold text-emerald-700 uppercase">KG</span>
            </div>
          </div>

          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                Qualities / Diff
              </span>
              <div className="p-1.5 rounded-lg bg-teal-50 text-teal-700">
                <SlidersHorizontal className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-2xl sm:text-3xl font-black text-slate-900 font-mono tracking-tight">
                {summary.uniqueQualitiesCount}
              </span>
              <span className="text-xs font-bold text-teal-700 font-mono">
                • {fmtSignedKg(summary.totalWeightDiffKg)} kg
              </span>
            </div>
          </div>
        </div>

        {/* Search & Filters */}
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs space-y-3">
          <div className="flex flex-col md:flex-row items-stretch md:items-center gap-3">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                type="text"
                placeholder="Search Roll Number, Quality, Loom #, Size, Remarks..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-9 pr-8 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-slate-900 focus:bg-white transition-all text-slate-900 placeholder:text-slate-400"
              />
              {search && (
                <button
                  onClick={() => setSearch("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="w-full md:w-56">
              <select
                value={selectedQuality}
                onChange={(e) => setSelectedQuality(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-slate-900 font-medium cursor-pointer"
              >
                <option value="ALL">All Qualities</option>
                {availableQualities.map((q) => (
                  <option key={q.code} value={q.code}>
                    {q.code}
                  </option>
                ))}
              </select>
            </div>

            <div className="w-full md:w-40">
              <select
                value={selectedLoom}
                onChange={(e) => setSelectedLoom(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-slate-900 font-medium cursor-pointer"
              >
                <option value="ALL">All Looms</option>
                {availableLooms.map((loomNo) => (
                  <option key={loomNo} value={String(loomNo)}>
                    Loom #{loomNo}
                  </option>
                ))}
              </select>
            </div>

            <div className="w-full md:w-40">
              <select
                value={selectedShift}
                onChange={(e) => setSelectedShift(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-slate-900 font-medium cursor-pointer"
              >
                <option value="ALL">All Shifts</option>
                <option value="DAY">Day Shift</option>
                <option value="NIGHT">Night Shift</option>
                {availableShifts.map((s) => (
                  <option key={s.id} value={s.name}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-100 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-slate-500 font-semibold mr-1">Date:</span>
              {(["ALL", "TODAY", "7DAYS", "30DAYS"] as const).map((preset) => (
                <button
                  key={preset}
                  onClick={() => {
                    setDatePreset(preset);
                    setDateFrom("");
                    setDateTo("");
                  }}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-all cursor-pointer ${
                    datePreset === preset && !dateFrom && !dateTo
                      ? "bg-sky-600 text-white font-bold shadow-xs"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  {preset === "ALL"
                    ? "All Time"
                    : preset === "TODAY"
                    ? "Today"
                    : preset === "7DAYS"
                    ? "Last 7 Days"
                    : "Last 30 Days"}
                </button>
              ))}

              <div className="flex items-center gap-1 ml-2">
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => {
                    setDateFrom(e.target.value);
                    setDatePreset("ALL");
                  }}
                  className="px-2 py-0.5 bg-slate-50 border border-slate-200 rounded text-xs text-slate-700"
                />
                <span className="text-slate-400">to</span>
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => {
                    setDateTo(e.target.value);
                    setDatePreset("ALL");
                  }}
                  className="px-2 py-0.5 bg-slate-50 border border-slate-200 rounded text-xs text-slate-700"
                />
              </div>
            </div>

            {hasActiveFilters && (
              <button
                onClick={handleResetFilters}
                className="text-xs font-semibold text-rose-600 hover:text-rose-700 inline-flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Reset Filters</span>
              </button>
            )}
          </div>
        </div>

        {/* Main Register Table Card */}
        <div
          className={
            isFullscreen
              ? "fixed inset-0 z-50 bg-background flex flex-col p-4 md:p-6 shadow-2xl overflow-hidden"
              : "bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden"
          }
        >
          {/* Toolbar with View Toggle */}
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50/50">
            <div className="flex items-center gap-2.5 flex-wrap">
              <button
                type="button"
                onClick={() => setIsFullscreen(!isFullscreen)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 transition-all shadow-2xs cursor-pointer active:scale-95 shrink-0"
              >
                {isFullscreen ? (
                  <>
                    <Minimize2 className="h-3.5 w-3.5 text-sky-600" />
                    <span>Collapse</span>
                  </>
                ) : (
                  <>
                    <Maximize2 className="h-3.5 w-3.5 text-sky-600" />
                    <span>Expand</span>
                  </>
                )}
              </button>

              {/* Minimalist Segmented View Toggle */}
              <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5">
                <button
                  type="button"
                  onClick={() => setViewMode("roll")}
                  className={`px-3 py-1 text-xs font-semibold rounded-md transition-all cursor-pointer ${
                    viewMode === "roll"
                      ? "bg-white text-slate-900 shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Roll-Wise Stock ({rolls.length})
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("quality")}
                  className={`px-3 py-1 text-xs font-semibold rounded-md transition-all cursor-pointer ${
                    viewMode === "quality"
                      ? "bg-white text-slate-900 shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Quality-Wise Stock ({summary.uniqueQualitiesCount})
                </button>
              </div>
            </div>

            <div className="text-xs text-slate-500 font-medium">
              Scope: <span className="font-semibold text-slate-800">{filterLabel}</span>
            </div>
          </div>

          <div className={isFullscreen ? "overflow-x-auto overflow-y-auto flex-1 border rounded-lg bg-card" : "overflow-x-auto min-w-full"}>
            {viewMode === "roll" ? (
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600 uppercase tracking-wider">
                    <th className="py-2.5 px-3 w-10 text-center">#</th>
                    <th className="py-2.5 px-3 w-36 font-bold text-slate-700">Roll Number</th>
                    <th className="py-2.5 px-3 min-w-[200px] font-bold text-slate-700">Quality</th>
                    <th className="py-2.5 px-3 w-20 text-center">Width</th>
                    <th className="py-2.5 px-3 w-20 text-center font-bold text-sky-700">Loom #</th>
                    <th className="py-2.5 px-3 w-28 text-right">In Mtr</th>
                    <th className="py-2.5 px-3 w-28 text-right">In Wt (kg)</th>
                    <th className="py-2.5 px-3 w-28 text-right font-bold text-sky-800">Out Mtr</th>
                    <th className="py-2.5 px-3 w-28 text-right font-bold text-emerald-700">Out Wt (kg)</th>
                    <th className="py-2.5 px-3 w-28 text-right font-bold text-teal-800">Wt Diff (kg)</th>
                    <th className="py-2.5 px-3 w-24 text-right font-semibold text-purple-700">Avg Out</th>
                    <th className="py-2.5 px-3 w-24 text-right font-bold text-emerald-800">Coating</th>
                    <th className="py-2.5 px-3 w-28 text-center">Date</th>
                    <th className="py-2.5 px-3 w-24 text-center">Shift</th>
                    <th className="py-2.5 px-3 min-w-[120px]">Operator</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {loading ? (
                    <tr>
                      <td colSpan={15} className="py-16 text-center text-slate-500">
                        <div className="flex flex-col items-center justify-center gap-2">
                          <RefreshCw className="h-6 w-6 animate-spin text-slate-400" />
                          <p className="text-xs font-semibold">Loading laminated roll stock...</p>
                        </div>
                      </td>
                    </tr>
                  ) : rolls.length === 0 ? (
                    <tr>
                      <td colSpan={15} className="py-16 text-center text-slate-500">
                        <div className="flex flex-col items-center justify-center gap-2">
                          <Package className="h-8 w-8 text-slate-300" />
                          <p className="text-sm font-bold text-slate-700">No laminated rolls found</p>
                          <p className="text-xs text-slate-400">
                            Rolls selected in Lamination Production Report appear here automatically.
                          </p>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    rolls.map((r, idx) => (
                      <tr key={r.id || idx} className="hover:bg-slate-50/80 transition-colors group">
                        <td className="py-2.5 px-3 text-center text-slate-400 font-medium">{idx + 1}</td>
                        <td className="py-2.5 px-3">
                          <div className="inline-flex items-center gap-1.5">
                            <span className="font-mono font-bold text-xs text-slate-900 bg-slate-100 px-2 py-0.5 rounded-md border border-slate-200">
                              {r.rollNumber || "—"}
                            </span>
                            <button
                              onClick={() => handleCopyRoll(r.rollNumber)}
                              className="p-1 text-slate-400 hover:text-slate-700 rounded-sm opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                              title="Copy Roll Number"
                            >
                              {copiedRoll === r.rollNumber ? (
                                <Check className="h-3 w-3 text-emerald-600" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                            </button>
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <RecipeQualityBadge value={r.quality} />
                        </td>
                        <td className="py-2.5 px-3 text-center font-mono text-slate-600">
                          {r.size || "—"}
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          <span className="inline-block px-2 py-0.5 font-mono font-bold text-sky-800 bg-sky-50 border border-sky-200 rounded text-xs">
                            {r.loomNumber ? `#${r.loomNumber}` : "—"}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-slate-600">
                          {r.rollMeter > 0 ? r.rollMeter.toLocaleString() : "—"}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-slate-600">
                          {r.netWeightBefore > 0 ? r.netWeightBefore.toFixed(1) : "—"}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold text-sky-800">
                          {r.productionMeter > 0 ? r.productionMeter.toLocaleString() : "—"}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold text-emerald-700">
                          {r.netWeightAfter > 0 ? r.netWeightAfter.toFixed(1) : "—"}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-mono font-bold ${
                            r.weightDiffKg >= 0 ? "text-teal-700" : "text-amber-700"
                          }`}
                        >
                          {r.netWeightAfter > 0 || r.netWeightBefore > 0 ? fmtSignedKg(r.weightDiffKg) : "—"}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-purple-700">
                          {r.avgWeightAfter > 0 ? `${r.avgWeightAfter.toFixed(1)}` : "—"}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold text-emerald-800">
                          {r.coating !== 0 ? `${r.coating.toFixed(1)}` : "—"}
                        </td>
                        <td className="py-2.5 px-3 text-center font-mono text-slate-700 text-[11px]">
                          {r.date || "—"}
                        </td>
                        <td className="py-2.5 px-3 text-center text-slate-600 text-[11px]">
                          {r.shiftName || "—"}
                        </td>
                        <td className="py-2.5 px-3 text-slate-700 truncate max-w-[140px]">
                          {r.operatorName || "—"}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                {rolls.length > 0 && (
                  <tfoot>
                    <tr className="bg-slate-50/80 border-t-2 border-slate-200 text-slate-800 font-mono font-bold text-xs">
                      <td colSpan={5} className="py-3 px-3 text-right font-sans uppercase tracking-wider text-slate-700">
                        TOTAL ({rolls.length} ROLLS):
                      </td>
                      <td className="py-3 px-3 text-right">{summary.totalInputMeters.toLocaleString()}</td>
                      <td className="py-3 px-3 text-right">{summary.totalInputWeightKg.toFixed(1)}</td>
                      <td className="py-3 px-3 text-right text-sky-800">{summary.totalOutputMeters.toLocaleString()}</td>
                      <td className="py-3 px-3 text-right text-emerald-700 font-black">{summary.totalOutputWeightKg.toFixed(1)}</td>
                      <td className={`py-3 px-3 text-right ${summary.totalWeightDiffKg >= 0 ? "text-teal-700" : "text-amber-700"}`}>
                        {fmtSignedKg(summary.totalWeightDiffKg)}
                      </td>
                      <td className="py-3 px-3 text-right text-purple-800">{summary.averageWeightOutPerMeter.toFixed(1)}</td>
                      <td className="py-3 px-3 text-right text-emerald-800">{summary.avgCoating.toFixed(1)}</td>
                      <td colSpan={3}></td>
                    </tr>
                  </tfoot>
                )}
              </table>
            ) : (
              /* QUALITY-WISE STOCK DESKTOP TABLE */
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600 uppercase tracking-wider">
                    <th className="py-2.5 px-3 w-12 text-center">#</th>
                    <th className="py-2.5 px-3 min-w-[220px] font-bold text-slate-700">Quality / Recipe</th>
                    <th className="py-2.5 px-3 w-24 text-center font-bold text-slate-700">Rolls</th>
                    <th className="py-2.5 px-3 w-32 text-right">Input Length (m)</th>
                    <th className="py-2.5 px-3 w-32 text-right">Input Wt (kg)</th>
                    <th className="py-2.5 px-3 w-36 text-right font-bold text-sky-800">Laminated Length (m)</th>
                    <th className="py-2.5 px-3 w-36 text-right font-bold text-emerald-700">Laminated Wt (kg)</th>
                    <th className="py-2.5 px-3 w-32 text-right font-bold text-teal-800">Weight Diff (kg)</th>
                    <th className="py-2.5 px-3 w-28 text-right font-semibold text-purple-700">Avg Out (g/m)</th>
                    <th className="py-2.5 px-3 w-28 text-right font-bold text-emerald-800">Avg Coating</th>
                    <th className="py-2.5 px-3 w-24 text-center">Share %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {loading ? (
                    <tr>
                      <td colSpan={11} className="py-16 text-center text-slate-500">
                        <RefreshCw className="h-6 w-6 animate-spin text-slate-400 mx-auto" />
                      </td>
                    </tr>
                  ) : summary.qualityBreakdown.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="py-16 text-center text-slate-500">
                        No quality-wise stock data available.
                      </td>
                    </tr>
                  ) : (
                    summary.qualityBreakdown.map((q, idx) => (
                      <tr
                        key={q.quality}
                        onClick={() => {
                          setSelectedQuality(q.quality);
                          setViewMode("roll");
                        }}
                        className="hover:bg-slate-50/90 transition-colors cursor-pointer"
                        title={`Click to view ${q.quality} rolls`}
                      >
                        <td className="py-3 px-3 text-center text-slate-400 font-medium">{idx + 1}</td>
                        <td className="py-3 px-3">
                          <RecipeQualityBadge value={q.quality} />
                        </td>
                        <td className="py-3 px-3 text-center font-mono font-bold text-slate-900">
                          {q.rollsCount}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-slate-600">
                          {q.totalInputMeters.toLocaleString()} m
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-slate-600">
                          {q.totalInputWeightKg.toFixed(1)} kg
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-bold text-sky-800">
                          {q.totalOutputMeters.toLocaleString()} m
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-black text-emerald-700">
                          {q.totalOutputWeightKg.toFixed(1)} kg
                        </td>
                        <td
                          className={`py-3 px-3 text-right font-mono font-bold ${
                            q.totalWeightDiffKg >= 0 ? "text-teal-700" : "text-amber-700"
                          }`}
                        >
                          {fmtSignedKg(q.totalWeightDiffKg)} kg
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-semibold text-purple-700">
                          {q.avgWeightOutPerMeter.toFixed(1)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-bold text-emerald-800">
                          {q.avgCoating.toFixed(1)}
                        </td>
                        <td className="py-3 px-3 text-center font-mono font-bold text-slate-700">
                          {q.percentageByWeight.toFixed(1)}%
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                {summary.qualityBreakdown.length > 0 && (
                  <tfoot>
                    <tr className="bg-slate-50/80 border-t-2 border-slate-200 text-slate-800 font-mono font-bold text-xs">
                      <td colSpan={2} className="py-3 px-3 text-right font-sans uppercase tracking-wider text-slate-700">
                        TOTAL ({summary.uniqueQualitiesCount} QUALITIES):
                      </td>
                      <td className="py-3 px-3 text-center">{summary.totalRolls}</td>
                      <td className="py-3 px-3 text-right">{summary.totalInputMeters.toLocaleString()} m</td>
                      <td className="py-3 px-3 text-right">{summary.totalInputWeightKg.toFixed(1)} kg</td>
                      <td className="py-3 px-3 text-right text-sky-800">{summary.totalOutputMeters.toLocaleString()} m</td>
                      <td className="py-3 px-3 text-right text-emerald-700 font-black">{summary.totalOutputWeightKg.toFixed(1)} kg</td>
                      <td className={`py-3 px-3 text-right ${summary.totalWeightDiffKg >= 0 ? "text-teal-700" : "text-amber-700"}`}>
                        {fmtSignedKg(summary.totalWeightDiffKg)} kg
                      </td>
                      <td className="py-3 px-3 text-right text-purple-800">{summary.averageWeightOutPerMeter.toFixed(1)}</td>
                      <td className="py-3 px-3 text-right text-emerald-800">{summary.avgCoating.toFixed(1)}</td>
                      <td className="py-3 px-3 text-center">100.0%</td>
                    </tr>
                  </tfoot>
                )}
              </table>
            )}
          </div>
        </div>
      </div>

      {/* =========================================================================
          MOBILE VIEW (Separate Touch-First App Layout)
          ========================================================================= */}
      <div className="block md:hidden space-y-3">
        {/* Mobile Header */}
        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="p-2 bg-sky-50 text-sky-700 border border-sky-200/90 rounded-xl shadow-2xs shrink-0">
                <Layers className="h-5 w-5 text-sky-600" />
              </div>
              <div className="min-w-0">
                <h1 className="text-base font-bold text-slate-900 tracking-tight leading-tight truncate">
                  Lam Roll Stock
                </h1>
                <p className="text-[11px] text-slate-400 font-medium truncate">
                  Laminated Fabric Floor Stock
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={fetchStockData}
                disabled={loading}
                className="p-1.5 text-slate-600 hover:bg-slate-100 rounded-lg border border-slate-200 shadow-2xs cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
              </button>
              <button
                type="button"
                onClick={() => exportLamRollStockExcel({ rolls, summary, filterLabel })}
                disabled={rolls.length === 0}
                className="p-1.5 text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded-lg border border-emerald-200 shadow-2xs cursor-pointer disabled:opacity-50"
              >
                <FileSpreadsheet className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setPrintModalOpen(true)}
                disabled={rolls.length === 0}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold text-white bg-sky-600 hover:bg-sky-700 rounded-lg shadow-2xs cursor-pointer disabled:opacity-50"
              >
                <Printer className="h-3.5 w-3.5" />
                <span>Print</span>
              </button>
            </div>
          </div>
        </div>

        {/* Mobile KPI Grid */}
        <div className="grid grid-cols-2 gap-2">
          <div className="bg-white border border-slate-200/80 rounded-xl p-3 shadow-2xs">
            <div className="flex items-center justify-between text-slate-400 mb-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Lam Rolls</span>
              <Package className="h-3.5 w-3.5 text-slate-500" />
            </div>
            <div className="flex items-baseline gap-1.5">
              <span className="text-xl font-black font-mono text-slate-900">
                {summary.totalRolls.toLocaleString()}
              </span>
              <span className="text-[10px] font-bold text-slate-500">Rolls</span>
            </div>
          </div>

          <div className="bg-white border border-slate-200/80 rounded-xl p-3 shadow-2xs">
            <div className="flex items-center justify-between text-sky-500 mb-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-sky-700">Output Mtr</span>
              <TrendingUp className="h-3.5 w-3.5 text-sky-600" />
            </div>
            <div className="flex items-baseline gap-1.5">
              <span className="text-xl font-black font-mono text-sky-700">
                {summary.totalOutputMeters.toLocaleString()}
              </span>
              <span className="text-[10px] font-bold text-sky-600">m</span>
            </div>
          </div>

          <div className="bg-white border border-slate-200/80 rounded-xl p-3 shadow-2xs">
            <div className="flex items-center justify-between text-emerald-500 mb-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">Output Wt</span>
              <Tag className="h-3.5 w-3.5 text-emerald-600" />
            </div>
            <div className="flex items-baseline gap-1.5">
              <span className="text-xl font-black font-mono text-emerald-700">
                {summary.totalOutputWeightKg.toFixed(1)}
              </span>
              <span className="text-[10px] font-bold text-emerald-600">kg</span>
            </div>
          </div>

          <div className="bg-white border border-slate-200/80 rounded-xl p-3 shadow-2xs">
            <div className="flex items-center justify-between text-teal-600 mb-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-teal-700">Wt Diff</span>
              <SlidersHorizontal className="h-3.5 w-3.5 text-teal-600" />
            </div>
            <div className="flex items-baseline gap-1">
              <span className="text-xl font-black font-mono text-slate-900">
                {fmtSignedKg(summary.totalWeightDiffKg)}
              </span>
              <span className="text-[10px] font-bold text-teal-700">kg</span>
            </div>
          </div>
        </div>

        {/* Mobile View Mode Toggle */}
        <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 border border-slate-200 rounded-xl">
          <button
            type="button"
            onClick={() => setViewMode("roll")}
            className={`py-2 text-xs font-bold rounded-lg transition-all cursor-pointer ${
              viewMode === "roll" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600"
            }`}
          >
            Roll-Wise ({rolls.length})
          </button>
          <button
            type="button"
            onClick={() => setViewMode("quality")}
            className={`py-2 text-xs font-bold rounded-lg transition-all cursor-pointer ${
              viewMode === "quality" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600"
            }`}
          >
            Quality-Wise ({summary.uniqueQualitiesCount})
          </button>
        </div>

        {/* Mobile Search & Filter Card */}
        <div className="bg-white border border-slate-200/80 rounded-2xl p-3 shadow-2xs space-y-2.5">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              placeholder="Search roll #, quality, loom #..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-8 pr-7 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-hidden focus:ring-2 focus:ring-sky-500 focus:bg-white text-slate-900"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            <select
              value={selectedQuality}
              onChange={(e) => setSelectedQuality(e.target.value)}
              className="w-full px-2 py-1.5 text-[11px] bg-slate-50 border border-slate-200 rounded-lg text-slate-900 font-medium truncate"
            >
              <option value="ALL">All Qualities</option>
              {availableQualities.map((q) => (
                <option key={q.code} value={q.code}>
                  {q.code}
                </option>
              ))}
            </select>

            <select
              value={selectedLoom}
              onChange={(e) => setSelectedLoom(e.target.value)}
              className="w-full px-2 py-1.5 text-[11px] bg-slate-50 border border-slate-200 rounded-lg text-slate-900 font-medium"
            >
              <option value="ALL">All Looms</option>
              {availableLooms.map((loomNo) => (
                <option key={loomNo} value={String(loomNo)}>
                  Loom #{loomNo}
                </option>
              ))}
            </select>

            <select
              value={selectedShift}
              onChange={(e) => setSelectedShift(e.target.value)}
              className="w-full px-2 py-1.5 text-[11px] bg-slate-50 border border-slate-200 rounded-lg text-slate-900 font-medium"
            >
              <option value="ALL">All Shifts</option>
              <option value="DAY">Day</option>
              <option value="NIGHT">Night</option>
            </select>
          </div>

          <div className="flex items-center justify-between gap-1 pt-1.5 border-t border-slate-100 text-xs">
            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
              {(["ALL", "TODAY", "7DAYS", "30DAYS"] as const).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setDatePreset(preset);
                    setDateFrom("");
                    setDateTo("");
                  }}
                  className={`px-2 py-1 rounded-md text-[10px] font-bold shrink-0 cursor-pointer ${
                    datePreset === preset && !dateFrom && !dateTo
                      ? "bg-sky-600 text-white shadow-2xs"
                      : "bg-slate-100 text-slate-600"
                  }`}
                >
                  {preset === "ALL"
                    ? "All Time"
                    : preset === "TODAY"
                    ? "Today"
                    : preset === "7DAYS"
                    ? "7 Days"
                    : "30 Days"}
                </button>
              ))}
            </div>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="text-[11px] font-bold text-rose-600 inline-flex items-center gap-0.5 cursor-pointer shrink-0"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Reset</span>
              </button>
            )}
          </div>
        </div>

        {/* Mobile Feed */}
        <div className="space-y-2.5">
          {loading ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-xs text-slate-500 flex flex-col items-center gap-2">
              <RefreshCw className="h-5 w-5 animate-spin text-slate-500" />
              <span>Loading Lam Roll Stock...</span>
            </div>
          ) : viewMode === "roll" ? (
            rolls.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-2xl p-6 text-center space-y-1.5">
                <Package className="h-8 w-8 text-slate-300 mx-auto" />
                <p className="text-xs font-bold text-slate-700">No laminated rolls in stock</p>
                <p className="text-[11px] text-slate-400">
                  Rolls selected in Lamination Production Report appear here automatically.
                </p>
              </div>
            ) : (
              rolls.map((r, idx) => (
                <div
                  key={r.id || idx}
                  className="bg-white border border-slate-200/80 rounded-2xl p-3 shadow-2xs space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="px-2 py-0.5 text-xs font-mono font-bold rounded-lg bg-slate-900 text-white shrink-0">
                        {r.rollNumber || "—"}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopyRoll(r.rollNumber)}
                        className="p-1 text-slate-400 hover:text-slate-700"
                      >
                        {copiedRoll === r.rollNumber ? (
                          <Check className="h-3 w-3 text-emerald-600" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                      </button>
                      {r.loomNumber > 0 && (
                        <span className="px-1.5 py-0.5 text-[11px] font-mono font-bold rounded-md bg-sky-50 text-sky-700 border border-sky-200 shrink-0">
                          Loom #{r.loomNumber}
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] font-mono font-semibold text-slate-500">
                      {r.size ? `${r.size} mm` : ""}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100">
                    <RecipeQualityBadge value={r.quality} />
                    <span className="text-[11px] font-mono font-bold text-emerald-700">
                      Coating: {r.coating.toFixed(1)} g/m
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-1.5 bg-slate-50/80 p-2 rounded-xl border border-slate-100 text-center">
                    <div>
                      <span className="block text-[9px] font-bold uppercase text-slate-400">Out Mtr</span>
                      <span className="text-xs font-black font-mono text-sky-700">
                        {r.productionMeter.toLocaleString()} m
                      </span>
                    </div>
                    <div className="border-x border-slate-200/60">
                      <span className="block text-[9px] font-bold uppercase text-emerald-600">Out Wt</span>
                      <span className="text-xs font-black font-mono text-emerald-700">
                        {r.netWeightAfter.toFixed(1)} kg
                      </span>
                    </div>
                    <div>
                      <span className="block text-[9px] font-bold uppercase text-teal-600">Wt Diff</span>
                      <span className={`text-xs font-black font-mono ${r.weightDiffKg >= 0 ? "text-teal-700" : "text-amber-700"}`}>
                        {fmtSignedKg(r.weightDiffKg)} kg
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[10px] text-slate-400 pt-1">
                    <div className="flex items-center gap-1">
                      <Calendar className="h-2.5 w-2.5 shrink-0" />
                      <span>{r.date || "—"}</span>
                      <span>•</span>
                      <span>{r.shiftName || "—"}</span>
                    </div>
                    <span className="text-slate-600 font-semibold truncate max-w-[140px]">
                      {r.operatorName || "—"}
                    </span>
                  </div>
                </div>
              ))
            )
          ) : summary.qualityBreakdown.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 text-center text-xs text-slate-500">
              No quality-wise stock available.
            </div>
          ) : (
            summary.qualityBreakdown.map((q) => (
              <div
                key={q.quality}
                onClick={() => {
                  setSelectedQuality(q.quality);
                  setViewMode("roll");
                }}
                className="bg-white border border-slate-200/80 rounded-2xl p-3 shadow-2xs space-y-2 active:scale-[0.99] transition-all cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <RecipeQualityBadge value={q.quality} />
                  <span className="px-2 py-0.5 text-[11px] font-mono font-bold rounded-md bg-slate-100 text-slate-800">
                    {q.rollsCount} Rolls • {q.percentageByWeight.toFixed(1)}%
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1.5 bg-slate-50/80 p-2 rounded-xl border border-slate-100 text-center">
                  <div>
                    <span className="block text-[9px] font-bold uppercase text-slate-400">Out Mtr</span>
                    <span className="text-xs font-black font-mono text-sky-700">
                      {q.totalOutputMeters.toLocaleString()} m
                    </span>
                  </div>
                  <div className="border-x border-slate-200/60">
                    <span className="block text-[9px] font-bold uppercase text-emerald-600">Out Wt</span>
                    <span className="text-xs font-black font-mono text-emerald-700">
                      {q.totalOutputWeightKg.toFixed(1)} kg
                    </span>
                  </div>
                  <div>
                    <span className="block text-[9px] font-bold uppercase text-teal-600">Wt Diff</span>
                    <span className={`text-xs font-black font-mono ${q.totalWeightDiffKg >= 0 ? "text-teal-700" : "text-amber-700"}`}>
                      {fmtSignedKg(q.totalWeightDiffKg)} kg
                    </span>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {printModalOpen && (
        <LamRollStockPrintModal
          open={printModalOpen}
          onClose={() => setPrintModalOpen(false)}
          rolls={rolls}
          summary={summary}
          filterLabel={filterLabel}
        />
      )}
    </div>
  );
}
