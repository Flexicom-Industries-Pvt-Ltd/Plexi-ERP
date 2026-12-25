"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  Check,
  Copy,
  FileSpreadsheet,
  Layers,
  Maximize2,
  Minimize2,
  Package,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Tag,
  X,
} from "lucide-react";
import {
  formatPrintingMachineLabel,
} from "@/lib/printing/printing-types";
import {
  PrintedRollStockApiResponse,
  PrintedRollStockItem,
  PrintedRollStockSummary,
} from "@/lib/printing/printed-roll-stock-types";
import { useProductionRealtime } from "@/hooks/useProductionRealtime";
import { RealtimeSyncBadge } from "@/components/production/RealtimeSyncBadge";
import {
  buildDataCentreBaseRef,
  DataCentreExportConfig,
  generateDataCentreExcel,
  generateDataCentrePrintHtml,
} from "@/lib/data-centre/export-print";
import { DownloadPdfButton } from "@/components/shared/DownloadPdfButton";
import { issueAndPrintDocument } from "@/lib/document-control/client-issue";
import { IssueDocumentDescriptor } from "@/lib/document-control/document-registry";

type StockTypeFilter = "ALL" | "LAM" | "UNLAM";
type DatePreset = "ALL" | "TODAY" | "7DAYS" | "30DAYS";

export function PrintedRollStockClient() {
  const [loading, setLoading] = useState(true);
  const [rolls, setRolls] = useState<PrintedRollStockItem[]>([]);
  const [summary, setSummary] = useState<PrintedRollStockSummary>({
    totalRolls: 0,
    lamRollsCount: 0,
    unlamRollsCount: 0,
    machine1RollsCount: 0,
    machine2RollsCount: 0,
    totalFabricMeters: 0,
    totalPrintMeters: 0,
    totalVarianceMeters: 0,
    totalNetWeightKg: 0,
    avgWeightGsm: 0,
    uniqueQualitiesCount: 0,
    uniqueCompaniesCount: 0,
    qualityBreakdown: [],
  });

  const [availableQualities, setAvailableQualities] = useState<Array<{ code: string }>>([]);
  const [availableShifts, setAvailableShifts] = useState<Array<{ id: string; name: string }>>([]);
  const [availableCompanies, setAvailableCompanies] = useState<string[]>([]);
  const [availableMachines, setAvailableMachines] = useState<string[]>(["Machine-1", "Machine-2"]);

  const [viewMode, setViewMode] = useState<"roll" | "quality">("roll");
  const [stockTypeFilter, setStockTypeFilter] = useState<StockTypeFilter>("ALL");
  const [selectedMachine, setSelectedMachine] = useState<string>("ALL");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [selectedQuality, setSelectedQuality] = useState("ALL");
  const [selectedShift, setSelectedShift] = useState("ALL");
  const [selectedCompany, setSelectedCompany] = useState("ALL");
  const [datePreset, setDatePreset] = useState<DatePreset>("ALL");

  const [copiedRoll, setCopiedRoll] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [printPreviewOpen, setPrintPreviewOpen] = useState(false);
  const [printing, setPrinting] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 220);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    if (!isFullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsFullscreen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isFullscreen]);

  const fetchStock = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (debouncedSearch.trim()) params.append("search", debouncedSearch.trim());
      if (selectedQuality !== "ALL") params.append("quality", selectedQuality);
      if (selectedShift !== "ALL") params.append("shiftName", selectedShift);
      if (selectedMachine !== "ALL") params.append("machineNo", selectedMachine);
      if (selectedCompany !== "ALL") params.append("companyName", selectedCompany);
      if (stockTypeFilter !== "ALL") params.append("stockType", stockTypeFilter);

      if (datePreset === "TODAY") {
        params.append("date", new Date().toISOString().slice(0, 10));
      } else if (datePreset === "7DAYS") {
        const d = new Date();
        d.setDate(d.getDate() - 7);
        params.append("dateFrom", d.toISOString().slice(0, 10));
      } else if (datePreset === "30DAYS") {
        const d = new Date();
        d.setDate(d.getDate() - 30);
        params.append("dateFrom", d.toISOString().slice(0, 10));
      }

      const res = await fetch(`/api/production/printing/roll-stock?${params.toString()}`, {
        cache: "no-store",
      });
      const json: PrintedRollStockApiResponse = await res.json();
      if (!res.ok || !json.success) {
        throw new Error((json as any)?.error || "Failed to load Printed Roll Stock");
      }
      setRolls(json.rolls || []);
      if (json.summary) setSummary(json.summary);
      setAvailableQualities(json.availableQualities || []);
      setAvailableShifts(json.availableShifts || []);
      setAvailableCompanies(json.availableCompanies || []);
      if (json.availableMachines && json.availableMachines.length > 0) {
        setAvailableMachines(json.availableMachines);
      }
    } catch (err: any) {
      toast.error(err?.message || "Failed to load Printed Roll Stock");
    } finally {
      setLoading(false);
    }
  }, [
    debouncedSearch,
    selectedQuality,
    selectedShift,
    selectedMachine,
    selectedCompany,
    stockTypeFilter,
    datePreset,
  ]);

  useEffect(() => {
    fetchStock();
  }, [fetchStock]);

  const realtime = useProductionRealtime({
    module: "printing",
    sheet: "production-report",
    onSync: () => {
      fetchStock();
    },
  });

  const handleCopyRoll = (rollNo: string) => {
    navigator.clipboard.writeText(rollNo);
    setCopiedRoll(rollNo);
    setTimeout(() => setCopiedRoll(null), 1500);
  };

  const resetFilters = () => {
    setSearch("");
    setStockTypeFilter("ALL");
    setSelectedQuality("ALL");
    setSelectedShift("ALL");
    setSelectedMachine("ALL");
    setSelectedCompany("ALL");
    setDatePreset("ALL");
  };

  const exportConfig = useMemo<DataCentreExportConfig<any>>(() => {
    const filterParts = [
      stockTypeFilter !== "ALL" ? `Stock: ${stockTypeFilter}` : null,
      selectedMachine !== "ALL" ? `Machine: ${formatPrintingMachineLabel(selectedMachine)}` : null,
      selectedQuality !== "ALL" ? `Quality: ${selectedQuality}` : null,
      selectedCompany !== "ALL" ? `Party: ${selectedCompany}` : null,
      selectedShift !== "ALL" ? `Shift: ${selectedShift}` : null,
      datePreset !== "ALL" ? `Range: ${datePreset}` : null,
    ].filter(Boolean);

    if (viewMode === "quality") {
      return {
        moduleKey: "PRINTED-ROLL-STOCK-QUALITY",
        title: "Printed Roll Stock — Quality-Wise Summary",
        subtitle: "Aggregated Printed Stock Grouped by Quality & Stock Origin (LAM / UNLAM)",
        orientation: "landscape" as const,
        filtersSummary: filterParts.join(" | ") || undefined,
        summaryStats: [
          { label: "Total Printed Rolls", value: summary.totalRolls },
          { label: "LAM / UNLAM", value: `${summary.lamRollsCount} / ${summary.unlamRollsCount}` },
          { label: "Total Print (m)", value: summary.totalPrintMeters.toLocaleString() },
          { label: "Total Weight (kg)", value: summary.totalNetWeightKg.toFixed(1) },
        ],
        columns: [
          { key: "qualityId", label: "ID", getValue: (q: any) => q.qualityId || "—" },
          { key: "quality", label: "Quality", getValue: (q: any) => q.quality },
          { key: "rollsCount", label: "Rolls", align: "right" as const, getValue: (q: any) => q.rollsCount },
          { key: "lamRolls", label: "LAM Rolls", align: "right" as const, getValue: (q: any) => q.lamRollsCount },
          { key: "unlamRolls", label: "UNLAM Rolls", align: "right" as const, getValue: (q: any) => q.unlamRollsCount },
          { key: "fabricM", label: "Fabric (m)", align: "right" as const, getValue: (q: any) => q.totalFabricMeters },
          { key: "printM", label: "Print (m)", align: "right" as const, getValue: (q: any) => q.totalPrintMeters },
          { key: "weightKg", label: "Net Wt (kg)", align: "right" as const, getValue: (q: any) => q.totalNetWeightKg },
          { key: "avgGsm", label: "Avg g/m", align: "right" as const, getValue: (q: any) => q.avgWeightGsm },
          { key: "share", label: "Wt Share %", align: "right" as const, getValue: (q: any) => `${q.percentageByWeight}%` },
        ],
        rows: summary.qualityBreakdown,
      };
    }

    return {
      moduleKey: "PRINTED-ROLL-STOCK",
      title: "Printed Roll Stock Register",
      subtitle: "Roll-Wise Printed Fabric Stock (LAM vs UNLAM Source Tracking)",
      orientation: "landscape" as const,
      filtersSummary: filterParts.join(" | ") || undefined,
      summaryStats: [
        { label: "Total Printed Rolls", value: summary.totalRolls },
        { label: "LAM / UNLAM", value: `${summary.lamRollsCount} / ${summary.unlamRollsCount}` },
        { label: "Total Print (m)", value: summary.totalPrintMeters.toLocaleString() },
        { label: "Total Weight (kg)", value: summary.totalNetWeightKg.toFixed(1) },
      ],
      columns: [
        { key: "rollNumber", label: "Roll No.", getValue: (r: PrintedRollStockItem) => r.rollNumber },
        {
          key: "stockType",
          label: "Stock Origin",
          align: "center" as const,
          getValue: (r: PrintedRollStockItem) =>
            r.stockType === "LAM" ? "LAM (Lam Roll Stock)" : "UNLAM (Loom Stock)",
        },
        { key: "partyDisplayName", label: "Party / Dest", getValue: (r: PrintedRollStockItem) => r.partyDisplayName },
        { key: "grade", label: "Grade", getValue: (r: PrintedRollStockItem) => r.grade },
        { key: "qualityId", label: "Q-ID", getValue: (r: PrintedRollStockItem) => r.qualityId || "—" },
        { key: "quality", label: "Quality", getValue: (r: PrintedRollStockItem) => r.quality },
        { key: "loomNumber", label: "Loom #", align: "center" as const, getValue: (r: PrintedRollStockItem) => r.loomNumber },
        { key: "machineNo", label: "Machine", align: "center" as const, getValue: (r: PrintedRollStockItem) => formatPrintingMachineLabel(r.machineNo) },
        { key: "prodM", label: "Prod (m)", align: "right" as const, getValue: (r: PrintedRollStockItem) => r.productionMeter },
        { key: "printM", label: "Print (m)", align: "right" as const, getValue: (r: PrintedRollStockItem) => r.printMeter },
        { key: "netWt", label: "Net Wt (kg)", align: "right" as const, getValue: (r: PrintedRollStockItem) => r.netWeightKg },
        { key: "avgGsm", label: "Avg g/m", align: "right" as const, getValue: (r: PrintedRollStockItem) => r.avgWeightGsm },
        { key: "date", label: "Date", getValue: (r: PrintedRollStockItem) => r.date },
        { key: "shift", label: "Shift", getValue: (r: PrintedRollStockItem) => r.shiftName },
      ],
      rows: rolls,
    };
  }, [viewMode, summary, rolls, stockTypeFilter, selectedMachine, selectedQuality, selectedCompany, selectedShift, datePreset]);

  const buildDocMeta = (): IssueDocumentDescriptor => {
    const today = new Date().toISOString().slice(0, 10);
    return {
      baseRef: buildDataCentreBaseRef(exportConfig.moduleKey, today),
      sourceModule: "PRINTING",
      docType: "PRINTED_ROLL_STOCK",
      title: exportConfig.title,
      businessDate: today,
      referenceTag: stockTypeFilter,
      sourceUrl: "/dashboard/production/printing/roll-stock",
      summarySnapshot: {
        totalRolls: summary.totalRolls,
        lamRolls: summary.lamRollsCount,
        unlamRolls: summary.unlamRollsCount,
        totalPrintMeters: summary.totalPrintMeters,
      },
    };
  };

  const handlePrint = async () => {
    if (printing) return;
    setPrinting(true);
    try {
      const issued = await issueAndPrintDocument({
        descriptor: buildDocMeta(),
        generateHtml: () => generateDataCentrePrintHtml(exportConfig),
        iframeId: "printing-roll-stock-print-iframe",
      });
      toast.success(`Prepared print copy (${issued.docRef})`);
    } catch (err: any) {
      toast.error(err?.message || "Failed to print Printed Roll Stock");
    } finally {
      setPrinting(false);
    }
  };

  const handleExportExcel = () => {
    const file = generateDataCentreExcel(exportConfig);
    toast.success(`Exported ${exportConfig.rows.length} rows to ${file}`);
  };

  return (
    <div className="flex-1 space-y-5 p-4 md:p-8 pt-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <span className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">
            Printing Division
          </span>
          <div className="flex flex-wrap items-center gap-2.5 mt-1">
            <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-slate-900">
              Printed Roll Stock
            </h1>
            <RealtimeSyncBadge
              isConnected={realtime.isConnected}
              lastUpdatedBy={realtime.lastUpdatedBy}
              lastUpdatedAt={realtime.lastUpdatedAt}
              lastAction={realtime.lastAction}
              isSelfUpdate={realtime.isSelfUpdate}
            />
          </div>
          <p className="text-xs md:text-sm text-slate-500 mt-1">
            Live roll-wise and quality-wise register of printed rolls showing whether each roll came from Lam Roll Stock (LAM) or Unlaminated Loom Stock (UNLAM).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setPrintPreviewOpen(true)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 cursor-pointer disabled:opacity-50"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>Print / PDF</span>
          </button>

          <button
            type="button"
            onClick={handleExportExcel}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 cursor-pointer disabled:opacity-50"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            <span>Export .xlsx</span>
          </button>

          <button
            type="button"
            onClick={fetchStock}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-slate-900 hover:bg-slate-800 text-white cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            <span>Total Printed Rolls</span>
            <Package className="h-4 w-4 text-slate-400" />
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono text-slate-900">
            {summary.totalRolls}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            LAM: <strong className="text-slate-900">{summary.lamRollsCount}</strong> • UNLAM:{" "}
            <strong className="text-slate-900">{summary.unlamRollsCount}</strong> • M1:{" "}
            <strong className="text-slate-900">{summary.machine1RollsCount}</strong> / M2:{" "}
            <strong className="text-slate-900">{summary.machine2RollsCount}</strong>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            <span>Printed Meters</span>
            <Printer className="h-4 w-4 text-slate-400" />
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono text-slate-900">
            {summary.totalPrintMeters.toLocaleString()}{" "}
            <span className="text-xs font-normal text-slate-400">m</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            Fabric: {summary.totalFabricMeters.toLocaleString()} m
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            <span>Total Net Weight</span>
            <Layers className="h-4 w-4 text-slate-400" />
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono text-slate-900">
            {summary.totalNetWeightKg.toLocaleString(undefined, { maximumFractionDigits: 1 })}{" "}
            <span className="text-xs font-normal text-slate-400">kg</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            Avg: {summary.avgWeightGsm.toFixed(1)} g/m
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            <span>Qualities &amp; Parties</span>
            <Tag className="h-4 w-4 text-slate-400" />
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono text-slate-900">
            {summary.uniqueQualitiesCount}{" "}
            <span className="text-xs font-normal text-slate-500">
              / {summary.uniqueCompaniesCount} parties
            </span>
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Distinct printed specs</div>
        </div>
      </div>

      {/* Filters Bar */}
      <div className="bg-white rounded-xl border border-slate-200 p-3.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              placeholder="Search Roll No., Quality, Q001, Party, Loom..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full h-9 pl-8 pr-3 border border-slate-200 rounded-lg text-xs focus:outline-none focus:border-slate-900"
            />
          </div>

          <select
            value={selectedMachine}
            onChange={(e) => setSelectedMachine(e.target.value)}
            className="h-9 px-2.5 border border-slate-200 rounded-lg text-xs font-medium bg-white text-slate-700"
          >
            <option value="ALL">All Machines</option>
            {availableMachines.map((m) => (
              <option key={m} value={m}>
                {formatPrintingMachineLabel(m)}
              </option>
            ))}
          </select>

          <select
            value={selectedQuality}
            onChange={(e) => setSelectedQuality(e.target.value)}
            className="h-9 px-2.5 border border-slate-200 rounded-lg text-xs font-medium bg-white text-slate-700"
          >
            <option value="ALL">All Qualities</option>
            {availableQualities.map((q) => (
              <option key={q.code} value={q.code}>
                {q.code}
              </option>
            ))}
          </select>

          <select
            value={selectedCompany}
            onChange={(e) => setSelectedCompany(e.target.value)}
            className="h-9 px-2.5 border border-slate-200 rounded-lg text-xs font-medium bg-white text-slate-700"
          >
            <option value="ALL">All Parties</option>
            {availableCompanies.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            value={selectedShift}
            onChange={(e) => setSelectedShift(e.target.value)}
            className="h-9 px-2.5 border border-slate-200 rounded-lg text-xs font-medium bg-white text-slate-700"
          >
            <option value="ALL">All Shifts</option>
            {availableShifts.map((s) => (
              <option key={s.id} value={s.name}>
                {s.name}
              </option>
            ))}
          </select>

          <div className="inline-flex items-center gap-1 bg-slate-100 p-1 rounded-lg border border-slate-200 text-xs">
            {(["ALL", "TODAY", "7DAYS", "30DAYS"] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setDatePreset(p)}
                className={`px-2 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                  datePreset === p ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600"
                }`}
              >
                {p === "ALL" ? "All Time" : p === "TODAY" ? "Today" : p === "7DAYS" ? "7d" : "30d"}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={resetFilters}
            className="h-9 px-2.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 inline-flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reset</span>
          </button>
        </div>
      </div>

      {/* Main Table Card with Expand Button in Table Toolbar */}
      <div
        className={
          isFullscreen
            ? "fixed inset-0 z-50 bg-background flex flex-col p-4 md:p-6 shadow-2xl overflow-hidden"
            : "bg-white rounded-xl border border-slate-200 overflow-hidden"
        }
      >
        <div className="p-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => setIsFullscreen((p) => !p)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 shadow-2xs cursor-pointer transition-colors"
              title={isFullscreen ? "Collapse table (Esc)" : "Expand table to fullscreen"}
            >
              {isFullscreen ? (
                <>
                  <Minimize2 className="h-3.5 w-3.5 text-slate-700" />
                  <span>Collapse</span>
                </>
              ) : (
                <>
                  <Maximize2 className="h-3.5 w-3.5 text-slate-700" />
                  <span>Expand</span>
                </>
              )}
            </button>

            {/* View Toggle: Roll-Wise vs Quality-Wise */}
            <div className="inline-flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg border border-slate-200 text-xs">
              <button
                type="button"
                onClick={() => setViewMode("roll")}
                className={`px-3 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                  viewMode === "roll"
                    ? "bg-white text-slate-900 shadow-2xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Roll-Wise Stock ({summary.totalRolls})
              </button>
              <button
                type="button"
                onClick={() => setViewMode("quality")}
                className={`px-3 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                  viewMode === "quality"
                    ? "bg-white text-slate-900 shadow-2xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Quality-Wise Stock ({summary.uniqueQualitiesCount})
              </button>
            </div>
          </div>

          {/* Stock Origin Filter: ALL / LAM / UNLAM */}
          <div className="inline-flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg border border-slate-200 text-xs">
            {(
              [
                { id: "ALL", label: "All Sources" },
                { id: "LAM", label: "LAM Stock" },
                { id: "UNLAM", label: "UNLAM (Loom Stock)" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setStockTypeFilter(opt.id)}
                className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                  stockTypeFilter === opt.id
                    ? "bg-slate-900 text-white"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Content: Roll-Wise or Quality-Wise */}
        {viewMode === "quality" ? (
          <div className={isFullscreen ? "flex-1 overflow-auto" : "overflow-x-auto"}>
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                  <th className="py-2.5 px-3 text-center w-10">#</th>
                  <th className="py-2.5 px-3">Quality Spec</th>
                  <th className="py-2.5 px-3 text-right">Rolls</th>
                  <th className="py-2.5 px-3 text-right">LAM Stock</th>
                  <th className="py-2.5 px-3 text-right">UNLAM Stock</th>
                  <th className="py-2.5 px-3 text-right">Fabric (m)</th>
                  <th className="py-2.5 px-3 text-right">Printed (m)</th>
                  <th className="py-2.5 px-3 text-right">Net Wt (kg)</th>
                  <th className="py-2.5 px-3 text-right">Avg (g/m)</th>
                  <th className="py-2.5 px-3 text-right">Wt Share</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={10} className="py-10 text-center text-slate-400">
                      Loading Quality-Wise Printed Roll Stock...
                    </td>
                  </tr>
                ) : summary.qualityBreakdown.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-10 text-center text-slate-400">
                      No printed rolls match the active filters.
                    </td>
                  </tr>
                ) : (
                  summary.qualityBreakdown.map((q, idx) => (
                    <tr key={q.quality} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 text-center font-mono text-slate-400">{idx + 1}</td>
                      <td className="py-2.5 px-3 font-mono font-bold text-slate-900">
                        <div className="flex items-center gap-1.5">
                          {q.qualityId && (
                            <span className="px-1.5 py-0.5 rounded bg-slate-900 text-white text-[10px] font-mono">
                              {q.qualityId}
                            </span>
                          )}
                          <span>{q.quality}</span>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900">{q.rollsCount}</td>
                      <td className="py-2.5 px-3 text-right font-mono text-slate-800">{q.lamRollsCount}</td>
                      <td className="py-2.5 px-3 text-right font-mono text-slate-600">{q.unlamRollsCount}</td>
                      <td className="py-2.5 px-3 text-right font-mono text-slate-700">{q.totalFabricMeters.toLocaleString()}</td>
                      <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-900">{q.totalPrintMeters.toLocaleString()}</td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900">{q.totalNetWeightKg.toFixed(1)}</td>
                      <td className="py-2.5 px-3 text-right font-mono text-slate-700">{q.avgWeightGsm.toFixed(1)}</td>
                      <td className="py-2.5 px-3 text-right font-mono text-slate-600">{q.percentageByWeight}%</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <>
            {/* Desktop Roll-Wise Table */}
            <div className={isFullscreen ? "hidden md:block flex-1 overflow-auto" : "hidden md:block overflow-x-auto"}>
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                    <th className="py-2.5 px-3 text-center w-10">#</th>
                    <th className="py-2.5 px-3">Roll Number</th>
                    <th className="py-2.5 px-3 text-center">Stock Type</th>
                    <th className="py-2.5 px-3 text-center">Machine</th>
                    <th className="py-2.5 px-3">Party / Destination</th>
                    <th className="py-2.5 px-3">Grade / Drum</th>
                    <th className="py-2.5 px-3">Quality</th>
                    <th className="py-2.5 px-3 text-center">Loom #</th>
                    <th className="py-2.5 px-3 text-right">Prod (m)</th>
                    <th className="py-2.5 px-3 text-right">Print (m)</th>
                    <th className="py-2.5 px-3 text-right">Net Wt (kg)</th>
                    <th className="py-2.5 px-3 text-right">Avg (g/m)</th>
                    <th className="py-2.5 px-3">Date / Shift</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    <tr>
                      <td colSpan={13} className="py-10 text-center text-slate-400">
                        Loading Printed Roll Stock...
                      </td>
                    </tr>
                  ) : rolls.length === 0 ? (
                    <tr>
                      <td colSpan={13} className="py-10 text-center text-slate-400">
                        No printed rolls match the active filters.
                      </td>
                    </tr>
                  ) : (
                    rolls.map((r, idx) => (
                      <tr key={r.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-2.5 px-3 text-center font-mono text-slate-400">{idx + 1}</td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-bold text-slate-900">{r.rollNumber}</span>
                            <button
                              type="button"
                              onClick={() => handleCopyRoll(r.rollNumber)}
                              className="p-1 rounded hover:bg-slate-100 text-slate-400 hover:text-slate-700 cursor-pointer"
                              title="Copy Roll Number"
                            >
                              {copiedRoll === r.rollNumber ? (
                                <Check className="h-3 w-3 text-slate-900" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                            </button>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-center whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold border ${
                              r.stockType === "LAM"
                                ? "bg-slate-900 text-white border-slate-900"
                                : "bg-slate-100 text-slate-700 border-slate-300"
                            }`}
                            title={
                              r.stockType === "LAM"
                                ? "Came from Lam Roll Stock"
                                : "Came from Unlaminated Loom Roll Stock"
                            }
                          >
                            {r.stockType === "LAM" ? "LAM Stock" : "UNLAM Stock"}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-center whitespace-nowrap">
                          <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                            {formatPrintingMachineLabel(r.machineNo)}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-medium text-slate-800 whitespace-nowrap">
                          {r.partyDisplayName}
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                          {[r.grade !== "—" ? r.grade : null, r.drumSize !== "—" ? r.drumSize : null]
                            .filter(Boolean)
                            .join(" • ") || "—"}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="flex items-center gap-1.5 font-mono">
                            {r.qualityId && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-800 text-[10px] font-bold">
                                {r.qualityId}
                              </span>
                            )}
                            <span className="font-semibold text-slate-800">{r.quality}</span>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-center font-mono text-slate-700">{r.loomNumber}</td>
                        <td className="py-2.5 px-3 text-right font-mono text-slate-700">{r.productionMeter.toLocaleString()}</td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900">{r.printMeter.toLocaleString()}</td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900">{r.netWeightKg.toFixed(1)}</td>
                        <td className="py-2.5 px-3 text-right font-mono text-slate-600">{r.avgWeightGsm.toFixed(1)}</td>
                        <td className="py-2.5 px-3 whitespace-nowrap text-slate-600">
                          <div>{r.date}</div>
                          <div className="text-[10px] text-slate-400">{r.shiftName}</div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Mobile Card Layout */}
            <div className={isFullscreen ? "md:hidden flex-1 overflow-auto p-3 space-y-2.5" : "md:hidden p-3 space-y-2.5"}>
              {loading ? (
                <div className="bg-white rounded-xl border border-slate-200 p-6 text-center text-xs text-slate-400">
                  Loading Printed Roll Stock...
                </div>
              ) : (
                rolls.map((r) => (
                  <div key={r.id} className="bg-white rounded-xl border border-slate-200 p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-bold text-xs text-slate-900">{r.rollNumber}</span>
                      <div className="flex items-center gap-1.5">
                        <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                          {formatPrintingMachineLabel(r.machineNo)}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                            r.stockType === "LAM"
                              ? "bg-slate-900 text-white border-slate-900"
                              : "bg-slate-100 text-slate-700 border-slate-300"
                          }`}
                        >
                          {r.stockType === "LAM" ? "LAM Stock" : "UNLAM Stock"}
                        </span>
                      </div>
                    </div>
                    <div className="text-xs font-medium text-slate-800">{r.partyDisplayName}</div>
                    <div className="font-mono text-[11px] text-slate-700">
                      {r.qualityId ? `${r.qualityId} • ` : ""}
                      {r.quality} (Loom #{r.loomNumber})
                    </div>
                    <div className="flex flex-wrap justify-between gap-2 pt-1.5 border-t border-slate-100 font-mono text-[11px] text-slate-600">
                      <span>Print: {r.printMeter.toLocaleString()} m</span>
                      <span>Wt: {r.netWeightKg.toFixed(1)} kg</span>
                      <span>{r.date}</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </>
        )}
      </div>

      {/* Print Preview Modal */}
      {printPreviewOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-3 md:p-6">
          <div className="bg-white rounded-xl border border-slate-200 shadow-2xl w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-sm font-bold text-slate-900">
                  {exportConfig.title} — Print &amp; PDF Preview
                </div>
                <div className="text-[11px] font-mono text-slate-500">
                  {buildDataCentreBaseRef(exportConfig.moduleKey)} • {exportConfig.rows.length} rows
                </div>
              </div>
              <div className="flex items-center gap-2">
                <DownloadPdfButton
                  getHtml={() => generateDataCentrePrintHtml(exportConfig)}
                  fileName={buildDataCentreBaseRef(exportConfig.moduleKey)}
                  title={exportConfig.title}
                  documentMeta={buildDocMeta()}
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
                  onClick={() => setPrintPreviewOpen(false)}
                  className="p-1.5 rounded-lg hover:bg-slate-200 text-slate-500 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto bg-slate-100 p-4 md:p-6">
              <iframe
                title="Printed Roll Stock Print Preview"
                srcDoc={generateDataCentrePrintHtml(exportConfig)}
                className="w-full h-[68vh] bg-white border border-slate-300 rounded shadow-xs"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
