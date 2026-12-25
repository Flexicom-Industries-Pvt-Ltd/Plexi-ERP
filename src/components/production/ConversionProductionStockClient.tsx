"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  Award,
  FileSpreadsheet,
  Layers,
  Maximize2,
  Minimize2,
  Package,
  Printer,
  RefreshCw,
  RotateCcw,
  Scale,
  Search,
  Users,
  X,
} from "lucide-react";
import {
  CONVERTEX_MACHINES,
  ConversionDivision,
  ConversionProductionStockApiResponse,
  ConversionProductionStockSummary,
  VALVOMATIC_MACHINES,
} from "@/lib/production/conversion-stock-types";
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

type StockViewMode = "quality" | "party";
type DatePreset = "ALL" | "TODAY" | "7DAYS" | "30DAYS";

interface ConversionProductionStockClientProps {
  division: ConversionDivision;
}

export function ConversionProductionStockClient({
  division,
}: ConversionProductionStockClientProps) {
  const isValvomatic = division === "VALVOMATIC";
  const divisionLabel = isValvomatic ? "Valvomatic" : "Convertex";
  const apiPath = isValvomatic
    ? "/api/production/valvomatic/stock"
    : "/api/production/convertex/stock";
  const sourceUrl = isValvomatic
    ? "/dashboard/production/valvomatic/stock"
    : "/dashboard/production/convertex/stock";
  const realtimeModule = isValvomatic ? "valvomatic" : "convertex";
  const defaultMachines = useMemo(
    () =>
      isValvomatic ? [...VALVOMATIC_MACHINES] : [...CONVERTEX_MACHINES],
    [isValvomatic]
  );

  const [loading, setLoading] = useState(true);
  const [summary, setSummary] = useState<ConversionProductionStockSummary>({
    totalRolls: 0,
    totalPieces: 0,
    totalKg: 0,
    uniqueQualitiesCount: 0,
    uniquePartiesCount: 0,
    byQuality: [],
    byParty: [],
  });

  const [availableQualities, setAvailableQualities] = useState<Array<{ code: string }>>([]);
  const [availableParties, setAvailableParties] = useState<string[]>([]);
  const [availableShifts, setAvailableShifts] = useState<Array<{ id: string; name: string }>>([]);
  const [availableMachines, setAvailableMachines] = useState<string[]>(defaultMachines);

  const [viewMode, setViewMode] = useState<StockViewMode>("quality");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [selectedMachine, setSelectedMachine] = useState("ALL");
  const [selectedQuality, setSelectedQuality] = useState("ALL");
  const [selectedParty, setSelectedParty] = useState("ALL");
  const [selectedShift, setSelectedShift] = useState("ALL");
  const [datePreset, setDatePreset] = useState<DatePreset>("ALL");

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
      if (selectedMachine !== "ALL") params.append("machineNo", selectedMachine);
      if (selectedQuality !== "ALL") params.append("quality", selectedQuality);
      if (selectedParty !== "ALL") params.append("companyName", selectedParty);
      if (selectedShift !== "ALL") params.append("shiftName", selectedShift);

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

      const res = await fetch(`${apiPath}?${params.toString()}`, {
        cache: "no-store",
      });
      const json: ConversionProductionStockApiResponse = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(
          (json as any)?.error || `Failed to load ${divisionLabel} Production Stock`
        );
      }
      if (json.summary) setSummary(json.summary);
      setAvailableQualities(json.availableQualities || []);
      setAvailableParties(json.availableParties || []);
      setAvailableShifts(json.availableShifts || []);
      if (json.availableMachines && json.availableMachines.length > 0) {
        setAvailableMachines(json.availableMachines);
      }
    } catch (err: any) {
      toast.error(err?.message || `Failed to load ${divisionLabel} Production Stock`);
    } finally {
      setLoading(false);
    }
  }, [
    apiPath,
    divisionLabel,
    debouncedSearch,
    selectedMachine,
    selectedQuality,
    selectedParty,
    selectedShift,
    datePreset,
  ]);

  useEffect(() => {
    fetchStock();
  }, [fetchStock]);

  const realtime = useProductionRealtime({
    module: realtimeModule,
    sheet: "daily-report",
    onSync: () => {
      fetchStock();
    },
  });

  const resetFilters = () => {
    setSearch("");
    setSelectedMachine("ALL");
    setSelectedQuality("ALL");
    setSelectedParty("ALL");
    setSelectedShift("ALL");
    setDatePreset("ALL");
  };

  const exportConfig = useMemo<DataCentreExportConfig<any>>(() => {
    const filterParts = [
      selectedMachine !== "ALL" ? `Machine: ${selectedMachine}` : null,
      selectedQuality !== "ALL" ? `Quality: ${selectedQuality}` : null,
      selectedParty !== "ALL" ? `Party: ${selectedParty}` : null,
      selectedShift !== "ALL" ? `Shift: ${selectedShift}` : null,
      datePreset !== "ALL" ? `Range: ${datePreset}` : null,
    ].filter(Boolean);

    const commonStats = [
      { label: "Total Pieces", value: summary.totalPieces.toLocaleString() },
      { label: "Total Weight (kg)", value: summary.totalKg.toFixed(1) },
      { label: "Qualities", value: summary.uniqueQualitiesCount },
      { label: "Parties", value: summary.uniquePartiesCount },
    ];

    if (viewMode === "party") {
      return {
        moduleKey: `${division}-STOCK-PARTY`,
        title: `${divisionLabel} Production Stock — Party-Wise`,
        subtitle: `Party & Destination Finished Bag Stock in Pieces and Weight (Kg)`,
        orientation: "landscape" as const,
        filtersSummary: filterParts.join(" | ") || undefined,
        summaryStats: commonStats,
        columns: [
          { key: "party", label: "Party / Destination", getValue: (p: any) => p.partyDisplayName },
          { key: "qualitiesCount", label: "Qualities", align: "right" as const, getValue: (p: any) => p.qualitiesCount },
          { key: "rollsCount", label: "Batches", align: "right" as const, getValue: (p: any) => p.rollsCount },
          { key: "totalPieces", label: "Stock (Pieces)", align: "right" as const, getValue: (p: any) => p.totalPieces },
          { key: "totalKg", label: "Stock (Kg)", align: "right" as const, getValue: (p: any) => p.totalKg },
          { key: "shareKg", label: "Wt Share %", align: "right" as const, getValue: (p: any) => `${p.shareByKgPct}%` },
        ],
        rows: summary.byParty,
      };
    }

    return {
      moduleKey: `${division}-STOCK-QUALITY`,
      title: `${divisionLabel} Production Stock — Quality-Wise`,
      subtitle: `Quality-Wise Finished Bag Stock in Pieces and Weight (Kg)`,
      orientation: "landscape" as const,
      filtersSummary: filterParts.join(" | ") || undefined,
      summaryStats: commonStats,
      columns: [
        { key: "qualityId", label: "Q-ID", getValue: (q: any) => q.qualityId || "—" },
        { key: "quality", label: "Quality Spec", getValue: (q: any) => q.quality },
        { key: "partiesCount", label: "Parties", align: "right" as const, getValue: (q: any) => q.partiesCount },
        { key: "rollsCount", label: "Batches", align: "right" as const, getValue: (q: any) => q.rollsCount },
        { key: "totalPieces", label: "Stock (Pieces)", align: "right" as const, getValue: (q: any) => q.totalPieces },
        { key: "totalKg", label: "Stock (Kg)", align: "right" as const, getValue: (q: any) => q.totalKg },
        { key: "shareKg", label: "Wt Share %", align: "right" as const, getValue: (q: any) => `${q.shareByKgPct}%` },
      ],
      rows: summary.byQuality,
    };
  }, [
    viewMode,
    division,
    divisionLabel,
    summary,
    selectedMachine,
    selectedQuality,
    selectedParty,
    selectedShift,
    datePreset,
  ]);

  const buildDocMeta = (): IssueDocumentDescriptor => {
    const today = new Date().toISOString().slice(0, 10);
    return {
      baseRef: buildDataCentreBaseRef(exportConfig.moduleKey, today),
      sourceModule: division,
      docType: "PRODUCTION_STOCK",
      title: exportConfig.title,
      businessDate: today,
      machineNo: selectedMachine !== "ALL" ? selectedMachine : null,
      referenceTag: viewMode === "party" ? "Party-Wise" : "Quality-Wise",
      sourceUrl,
      summarySnapshot: {
        totalPieces: summary.totalPieces,
        totalKg: summary.totalKg,
        uniqueQualitiesCount: summary.uniqueQualitiesCount,
        uniquePartiesCount: summary.uniquePartiesCount,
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
        iframeId: `${realtimeModule}-stock-print-iframe`,
      });
      toast.success(`Prepared print copy (${issued.docRef})`);
    } catch (err: any) {
      toast.error(err?.message || `Failed to print ${divisionLabel} Production Stock`);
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
            {divisionLabel} Division
          </span>
          <div className="flex flex-wrap items-center gap-2.5 mt-1">
            <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-slate-900">
              {divisionLabel} Production Stock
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
            Quality-wise and party-wise finished production stock in pieces and kilograms.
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
            <span>Stock (Pieces)</span>
            <Package className="h-4 w-4 text-slate-400" />
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono text-slate-900">
            {summary.totalPieces.toLocaleString()}{" "}
            <span className="text-xs font-normal text-slate-400">pcs</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            Across {summary.totalRolls} production batches
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            <span>Stock (Weight)</span>
            <Scale className="h-4 w-4 text-slate-400" />
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono text-slate-900">
            {summary.totalKg.toLocaleString(undefined, { maximumFractionDigits: 1 })}{" "}
            <span className="text-xs font-normal text-slate-400">kg</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Finished bag weight</div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            <span>Qualities</span>
            <Layers className="h-4 w-4 text-slate-400" />
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono text-slate-900">
            {summary.uniqueQualitiesCount}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Active quality specs</div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            <span>Parties</span>
            <Users className="h-4 w-4 text-slate-400" />
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono text-slate-900">
            {summary.uniquePartiesCount}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Distinct customers / units</div>
        </div>
      </div>

      {/* Filters Bar */}
      <div className="bg-white rounded-xl border border-slate-200 p-3.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              placeholder="Search Quality, Q001, Party, Destination..."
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
                {m}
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
            value={selectedParty}
            onChange={(e) => setSelectedParty(e.target.value)}
            className="h-9 px-2.5 border border-slate-200 rounded-lg text-xs font-medium bg-white text-slate-700"
          >
            <option value="ALL">All Parties</option>
            {availableParties.map((p) => (
              <option key={p} value={p}>
                {p}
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
                  datePreset === p
                    ? "bg-white text-slate-900 shadow-2xs"
                    : "text-slate-600"
                }`}
              >
                {p === "ALL"
                  ? "All Time"
                  : p === "TODAY"
                  ? "Today"
                  : p === "7DAYS"
                  ? "7d"
                  : "30d"}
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

      {/* Main Stock Table Card (with Expand Button in Table Toolbar) */}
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

            <div className="inline-flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg border border-slate-200 text-xs">
              <button
                type="button"
                onClick={() => setViewMode("quality")}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                  viewMode === "quality"
                    ? "bg-white text-slate-900 shadow-2xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Award className="h-3.5 w-3.5" />
                <span>Quality-Wise ({summary.uniqueQualitiesCount})</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode("party")}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                  viewMode === "party"
                    ? "bg-white text-slate-900 shadow-2xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Users className="h-3.5 w-3.5" />
                <span>Party-Wise ({summary.uniquePartiesCount})</span>
              </button>
            </div>
          </div>

          <div className="text-xs font-mono text-slate-600">
            <strong>{summary.totalPieces.toLocaleString()}</strong> pcs •{" "}
            <strong>{summary.totalKg.toFixed(1)}</strong> kg
          </div>
        </div>

        {/* QUALITY-WISE VIEW */}
        {viewMode === "quality" ? (
          <>
            <div
              className={
                isFullscreen
                  ? "hidden md:block flex-1 overflow-auto"
                  : "hidden md:block overflow-x-auto"
              }
            >
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                    <th className="py-2.5 px-3 text-center w-10">#</th>
                    <th className="py-2.5 px-3">Quality Spec</th>
                    <th className="py-2.5 px-3 text-right">Parties</th>
                    <th className="py-2.5 px-3 text-right">Batches</th>
                    <th className="py-2.5 px-3 text-right">Stock (Pieces)</th>
                    <th className="py-2.5 px-3 text-right">Stock (Kg)</th>
                    <th className="py-2.5 px-3 text-right">Share (Kg)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-400">
                        Loading Quality-Wise Production Stock...
                      </td>
                    </tr>
                  ) : summary.byQuality.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-400">
                        No production stock records match the active filters.
                      </td>
                    </tr>
                  ) : (
                    summary.byQuality.map((q, idx) => (
                      <tr key={q.quality} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-2.5 px-3 text-center font-mono text-slate-400">
                          {idx + 1}
                        </td>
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
                        <td className="py-2.5 px-3 text-right font-mono text-slate-700">
                          {q.partiesCount}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-slate-600">
                          {q.rollsCount}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900">
                          {q.totalPieces.toLocaleString()}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900">
                          {q.totalKg.toFixed(1)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-slate-600">
                          {q.shareByKgPct}%
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                {summary.byQuality.length > 0 && (
                  <tfoot className="bg-slate-50 border-t-2 border-slate-300 font-bold text-slate-900 text-xs">
                    <tr>
                      <td className="py-2.5 px-3 text-center">Σ</td>
                      <td colSpan={2} className="py-2.5 px-3 uppercase tracking-wider">
                        Total Quality Stock ({summary.byQuality.length})
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono">{summary.totalRolls}</td>
                      <td className="py-2.5 px-3 text-right font-mono">
                        {summary.totalPieces.toLocaleString()}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono">
                        {summary.totalKg.toFixed(1)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono">100%</td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>

            {/* Mobile Quality Cards */}
            <div
              className={
                isFullscreen
                  ? "md:hidden flex-1 overflow-auto p-3 space-y-2.5"
                  : "md:hidden p-3 space-y-2.5"
              }
            >
              {loading ? (
                <div className="bg-white rounded-xl border border-slate-200 p-6 text-center text-xs text-slate-400">
                  Loading Quality-Wise Production Stock...
                </div>
              ) : summary.byQuality.length === 0 ? (
                <div className="bg-white rounded-xl border border-slate-200 p-6 text-center text-xs text-slate-400">
                  No production stock records match the active filters.
                </div>
              ) : (
                summary.byQuality.map((q) => (
                  <div
                    key={q.quality}
                    className="bg-white rounded-xl border border-slate-200 p-3.5 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-mono font-bold text-xs text-slate-900 min-w-0">
                        {q.qualityId && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-900 text-white text-[10px] shrink-0">
                            {q.qualityId}
                          </span>
                        )}
                        <span className="truncate">{q.quality}</span>
                      </div>
                      <span className="text-[11px] font-mono text-slate-500 shrink-0">
                        {q.shareByKgPct}%
                      </span>
                    </div>
                    <div className="flex items-center justify-between pt-1.5 border-t border-slate-100 font-mono text-xs text-slate-800">
                      <span>
                        <strong>{q.totalPieces.toLocaleString()}</strong> pcs
                      </span>
                      <span>
                        <strong>{q.totalKg.toFixed(1)}</strong> kg
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </>
        ) : (
          /* PARTY-WISE VIEW */
          <>
            <div
              className={
                isFullscreen
                  ? "hidden md:block flex-1 overflow-auto"
                  : "hidden md:block overflow-x-auto"
              }
            >
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                    <th className="py-2.5 px-3 text-center w-10">#</th>
                    <th className="py-2.5 px-3">Party / Destination</th>
                    <th className="py-2.5 px-3 text-right">Qualities</th>
                    <th className="py-2.5 px-3 text-right">Batches</th>
                    <th className="py-2.5 px-3 text-right">Stock (Pieces)</th>
                    <th className="py-2.5 px-3 text-right">Stock (Kg)</th>
                    <th className="py-2.5 px-3 text-right">Share (Kg)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-400">
                        Loading Party-Wise Production Stock...
                      </td>
                    </tr>
                  ) : summary.byParty.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-400">
                        No party production stock records match the active filters.
                      </td>
                    </tr>
                  ) : (
                    summary.byParty.map((p, idx) => (
                      <tr
                        key={`${p.companyName}-${p.unitName}-${idx}`}
                        className="hover:bg-slate-50/70 transition-colors"
                      >
                        <td className="py-2.5 px-3 text-center font-mono text-slate-400">
                          {idx + 1}
                        </td>
                        <td className="py-2.5 px-3 font-semibold text-slate-900">
                          {p.partyDisplayName}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-slate-700">
                          {p.qualitiesCount}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-slate-600">
                          {p.rollsCount}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900">
                          {p.totalPieces.toLocaleString()}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900">
                          {p.totalKg.toFixed(1)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-slate-600">
                          {p.shareByKgPct}%
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                {summary.byParty.length > 0 && (
                  <tfoot className="bg-slate-50 border-t-2 border-slate-300 font-bold text-slate-900 text-xs">
                    <tr>
                      <td className="py-2.5 px-3 text-center">Σ</td>
                      <td colSpan={2} className="py-2.5 px-3 uppercase tracking-wider">
                        Total Party Stock ({summary.byParty.length})
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono">{summary.totalRolls}</td>
                      <td className="py-2.5 px-3 text-right font-mono">
                        {summary.totalPieces.toLocaleString()}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono">
                        {summary.totalKg.toFixed(1)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono">100%</td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>

            {/* Mobile Party Cards */}
            <div
              className={
                isFullscreen
                  ? "md:hidden flex-1 overflow-auto p-3 space-y-2.5"
                  : "md:hidden p-3 space-y-2.5"
              }
            >
              {loading ? (
                <div className="bg-white rounded-xl border border-slate-200 p-6 text-center text-xs text-slate-400">
                  Loading Party-Wise Production Stock...
                </div>
              ) : summary.byParty.length === 0 ? (
                <div className="bg-white rounded-xl border border-slate-200 p-6 text-center text-xs text-slate-400">
                  No party production stock records match the active filters.
                </div>
              ) : (
                summary.byParty.map((p, idx) => (
                  <div
                    key={`${p.companyName}-${p.unitName}-${idx}`}
                    className="bg-white rounded-xl border border-slate-200 p-3.5 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-xs text-slate-900 truncate">
                        {p.partyDisplayName}
                      </span>
                      <span className="text-[11px] font-mono text-slate-500 shrink-0">
                        {p.shareByKgPct}%
                      </span>
                    </div>
                    <div className="flex items-center justify-between pt-1.5 border-t border-slate-100 font-mono text-xs text-slate-800">
                      <span>
                        <strong>{p.totalPieces.toLocaleString()}</strong> pcs
                      </span>
                      <span>
                        <strong>{p.totalKg.toFixed(1)}</strong> kg
                      </span>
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
                title={`${divisionLabel} Production Stock Print Preview`}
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
