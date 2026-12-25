"use client";

import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { format } from "date-fns";
import { toast } from "sonner";
import {
  Droplets,
  Plus,
  Trash2,
  Printer,
  Maximize2,
  Minimize2,
  RefreshCw,
  Gauge,
  Scale,
  Calendar,
  Clock,
  User,
  CheckCircle2,
  FileCheck,
  Sparkles,
  Loader2,
  AlertCircle,
} from "lucide-react";
import {
  PrintingRawMaterialReportData,
  PrintingRawMaterialEntryItem,
  PrintingRawMaterialMasterItem,
  computePrintingRawMaterialTotals,
} from "@/lib/printing/printing-types";
import {
  FocusedPrintingRawMaterialCell,
  getPrintingRawMaterialRowKey,
  reconcileServerPrintingRawMaterialEntries,
  serializePrintingRawMaterialPayload,
} from "@/lib/printing/printing-raw-material-google-docs-sync";
import dynamic from "next/dynamic";
import { UniversalPersonnelInput } from "@/components/ui/UniversalPersonnelInput";
import { useProductionRealtime } from "@/hooks/useProductionRealtime";
import { RealtimeSyncBadge } from "@/components/production/RealtimeSyncBadge";
import { AutoSaveStatusPill } from "@/components/production/AutoSaveStatusPill";
import { useDebouncedAutoSave } from "@/hooks/useDebouncedAutoSave";
import { useModulePermissions } from "@/components/providers/PermissionsProvider";

const DEFAULT_PRINTING_RM_STARTER_ROWS = 5;

function createBlankPrintingRmRow(
  sequence: number,
  presetMaterial?: PrintingRawMaterialMasterItem
): PrintingRawMaterialEntryItem {
  return {
    sequence,
    rawMaterialId: presetMaterial?.id || undefined,
    materialName: presetMaterial?.name || "",
    unit: presetMaterial?.unit || "LITRE",
    consumedLitre: 0,
    conversionFactor: presetMaterial?.conversionFactor || 0.82,
    consumedKg: 0,
    ratioPercent: 0,
    mileage: 0,
    remarks: "",
  };
}

function isPrintingRmRowPopulated(entry: PrintingRawMaterialEntryItem): boolean {
  return Boolean(
    entry.id ||
      entry.materialName?.trim() ||
      Number(entry.consumedLitre) > 0 ||
      entry.remarks?.trim()
  );
}

function ensureStarterPrintingRmRows(
  rows: PrintingRawMaterialEntryItem[],
  minRows: number = DEFAULT_PRINTING_RM_STARTER_ROWS
): PrintingRawMaterialEntryItem[] {
  const normalized = rows.map((r, i) => ({ ...r, sequence: i + 1 }));
  while (normalized.length < minRows) {
    normalized.push(createBlankPrintingRmRow(normalized.length + 1));
  }
  return normalized;
}

const PrintingRawMaterialPrintModal = dynamic(
  () => import("./PrintingRawMaterialPrintModal").then((m) => m.PrintingRawMaterialPrintModal),
  { ssr: false }
);

export function PrintingRawMaterialEntryClient() {
  const { canWrite, canDelete } = useModulePermissions(["PRINTING", "PRODUCTION"]);
  const [date, setDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [shiftName, setShiftName] = useState<string>("Day Shift");
  const [machineNo, setMachineNo] = useState<string>("Machine-1");
  const [operatorName, setOperatorName] = useState<string>("");
  const [supervisorName, setSupervisorName] = useState<string>("");
  const [status, setStatus] = useState<"DRAFT" | "SUBMITTED" | "APPROVED">("DRAFT");
  const isReadOnly = !canWrite || status === "APPROVED";
  const isReadOnlyRef = useRef(isReadOnly);
  isReadOnlyRef.current = isReadOnly;

  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const d = sp.get("date");
    const s = sp.get("shift");
    const m = sp.get("machine");
    if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) setDate(d);
    if (s) setShiftName(s);
    if (m === "Machine-1" || m === "Machine-2") setMachineNo(m);
  }, []);
  const [remarks, setRemarks] = useState<string>("");
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);

  useEffect(() => {
    if (!isFullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsFullscreen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isFullscreen]);

  // Base production printed metres from Daily Report
  const [totalPrintMtrs, setTotalPrintMtrs] = useState<number>(0);

  // Entries (start with 5 blank starter rows so the table is ready immediately)
  const [entries, setEntries] = useState<PrintingRawMaterialEntryItem[]>(() =>
    ensureStarterPrintingRmRows([])
  );

  // Master materials for dropdown autocomplete
  const [masterMaterials, setMasterMaterials] = useState<PrintingRawMaterialMasterItem[]>([]);

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [printModalOpen, setPrintModalOpen] = useState(false);

  const isInitialLoadRef = useRef<boolean>(true);
  const lastUserEditTimeRef = useRef<number>(0);

  // Google Docs Concurrent Sync & Typing Isolation Refs
  const lastSavedPayloadRef = useRef<string>("");
  const hasUnsavedLocalEditsRef = useRef<boolean>(false);
  const activeFocusedCellRef = useRef<FocusedPrintingRawMaterialCell | null>(null);
  const deletedEntryIdsRef = useRef<Set<string>>(new Set());

  const [, setFocusedCellState] = useState<FocusedPrintingRawMaterialCell | null>(null);

  const setFocusedCell = useCallback((rowKey: string, field: keyof PrintingRawMaterialEntryItem) => {
    const next = { rowKey, field };
    activeFocusedCellRef.current = next;
    setFocusedCellState(next);
  }, []);

  const clearFocusedCell = useCallback(() => {
    activeFocusedCellRef.current = null;
    setFocusedCellState(null);
  }, []);

  // 1. Fetch Master Materials from Data Centre
  useEffect(() => {
    async function loadMasterMaterials() {
      try {
        const res = await fetch("/api/data-centre/printing-raw-materials?activeOnly=true");
        if (res.ok) {
          const data = await res.json();
          setMasterMaterials(Array.isArray(data) ? data : []);
        }
      } catch (err) {
        console.error("Failed to load master materials", err);
      }
    }
    loadMasterMaterials();
  }, []);

  const realtimeClientIdRef = useRef<string | undefined>(undefined);
  const broadcastSyncRef = useRef<((payload: any) => void) | null>(null);
  const markLocalEditRef = useRef<(() => void) | null>(null);

  // Compute live totals and row ratios/mileage
  const { totals, calculatedEntries } = useMemo(() => {
    return computePrintingRawMaterialTotals(entries, totalPrintMtrs);
  }, [entries, totalPrintMtrs]);

  const latestStateRef = useRef({
    date,
    shiftName,
    machineNo,
    operatorName,
    supervisorName,
    totalPrintMtrs,
    totals,
    status,
    remarks,
    entries,
  });
  latestStateRef.current = {
    date,
    shiftName,
    machineNo,
    operatorName,
    supervisorName,
    totalPrintMtrs,
    totals,
    status,
    remarks,
    entries,
  };

  const autoSave = useDebouncedAutoSave({
    delayMs: 1200,
    onSave: async ({ keepalive }) => {
      const current = latestStateRef.current;
      if (
        isReadOnlyRef.current ||
        isInitialLoadRef.current ||
        !current.date ||
        !current.shiftName
      ) {
        return "skipped";
      }

      const validEntries = current.entries.filter((e) => e.materialName && e.materialName.trim());
      const hasAnyData =
        validEntries.length > 0 ||
        Boolean(current.operatorName.trim()) ||
        Boolean(current.supervisorName.trim()) ||
        Boolean(current.remarks.trim()) ||
        current.totalPrintMtrs > 0;

      if (!hasAnyData && deletedEntryIdsRef.current.size === 0) return "skipped";

      const newStatus = current.status === "SUBMITTED" ? "SUBMITTED" : "DRAFT";
      const currentPayload = {
        date: current.date,
        shiftName: current.shiftName,
        machineNo: current.machineNo,
        operatorName: current.operatorName.trim() || undefined,
        supervisorName: current.supervisorName.trim() || undefined,
        totalPrintMtrs: current.totalPrintMtrs,
        totalConsumedLitre: current.totals.totalConsumedLitre,
        totalConsumedKg: current.totals.totalConsumedKg,
        overallMileage: current.totals.overallMileage,
        status: newStatus,
        remarks: current.remarks.trim() || undefined,
        entries: validEntries,
      };

      const serialized = serializePrintingRawMaterialPayload(currentPayload, validEntries);
      if (
        serialized === lastSavedPayloadRef.current &&
        deletedEntryIdsRef.current.size === 0
      ) {
        hasUnsavedLocalEditsRef.current = false;
        return "skipped";
      }

      const bodyStr = JSON.stringify({
        ...currentPayload,
        clientId: realtimeClientIdRef.current,
        deletedEntryIds: Array.from(deletedEntryIdsRef.current),
      });

      const res = await fetch("/api/production/printing/raw-materials", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: bodyStr,
        keepalive: keepalive && bodyStr.length <= 60000,
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `Failed to save raw material report (HTTP ${res.status})`);
      }

      lastSavedPayloadRef.current = serialized;
      hasUnsavedLocalEditsRef.current = false;
      deletedEntryIdsRef.current.clear();
      broadcastSyncRef.current?.({
        action: newStatus === "SUBMITTED" ? "SUBMIT" : "SAVE",
        date: current.date,
        shift: current.shiftName,
      });
      return "saved";
    },
  });

  const isAutoSaving = autoSave.isAutoSaving;
  const autoSaveError = autoSave.autoSaveError;
  const lastSavedAt = autoSave.lastAutoSavedAt;
  const autoSaveResetRef = useRef(autoSave.reset);
  autoSaveResetRef.current = autoSave.reset;

  // 2. Fetch Report for Date & Shift
  const loadReport = useCallback(async (silent: boolean = false) => {
    if (!date || !shiftName) return;
    if (!silent) {
      isInitialLoadRef.current = true;
      setLoading(true);
    }
    try {
      const res = await fetch(
        `/api/production/printing/raw-materials?date=${date}&shiftName=${encodeURIComponent(
          shiftName
        )}&machineNo=${encodeURIComponent(machineNo)}`
      );
      if (!res.ok) throw new Error("Failed to load report");
      const data = await res.json();

      if (data.report) {
        const rep = data.report;
        setOperatorName(rep.operatorName || "");
        setSupervisorName(rep.supervisorName || "");
        setStatus(rep.status || "DRAFT");
        setRemarks(rep.remarks || "");
        setTotalPrintMtrs(rep.totalPrintMtrs || data.dailyReportTotals?.totalPrintMtrs || 0);

        const incomingEntries: PrintingRawMaterialEntryItem[] = Array.isArray(rep.entries)
          ? rep.entries
          : [];

        setEntries((prev) => {
          const prevPopulated = prev.filter(isPrintingRmRowPopulated);
          if (prevPopulated.length === 0 && !hasUnsavedLocalEditsRef.current) {
            lastSavedPayloadRef.current = serializePrintingRawMaterialPayload(rep, incomingEntries);
            return ensureStarterPrintingRmRows(incomingEntries);
          }
          const reconciled = reconcileServerPrintingRawMaterialEntries({
            localEntries: prevPopulated,
            incomingEntries,
            focusedCell: activeFocusedCellRef.current,
            hasUnsavedLocalEdits: hasUnsavedLocalEditsRef.current,
            deletedEntryIds: deletedEntryIdsRef.current,
          });
          lastSavedPayloadRef.current = serializePrintingRawMaterialPayload(rep, incomingEntries);
          return ensureStarterPrintingRmRows(reconciled);
        });
        autoSaveResetRef.current(rep.updatedAt ? new Date(rep.updatedAt) : new Date());
      } else {
        // No report yet: load linked values from dailyReportTotals if no unsaved local edits
        if (!hasUnsavedLocalEditsRef.current) {
          if (data.dailyReportTotals) {
            setTotalPrintMtrs(data.dailyReportTotals.totalPrintMtrs || 0);
            setOperatorName(data.dailyReportTotals.operatorName || "");
            setSupervisorName(data.dailyReportTotals.supervisorName || "");
          } else {
            setTotalPrintMtrs(0);
            setOperatorName("");
            setSupervisorName("");
          }
          setStatus("DRAFT");
          setRemarks("");
          setEntries(ensureStarterPrintingRmRows([]));
          autoSaveResetRef.current(null);
        }
      }
    } catch (err) {
      if (!silent) toast.error(err instanceof Error ? err.message : "Failed to load raw material report");
    } finally {
      if (!silent) {
        setLoading(false);
        isInitialLoadRef.current = false;
      }
    }
  }, [date, shiftName, machineNo]);

  const realtime = useProductionRealtime({
    module: "printing",
    sheet: "raw-materials",
    date,
    shift: shiftName,
    onSync: (event?: { clientId?: string | null }) => {
      if (event?.clientId && event.clientId === realtimeClientIdRef.current) return;
      if (
        autoSave.isAutoSaving ||
        autoSave.isDirtyRef.current ||
        Date.now() - lastUserEditTimeRef.current < 2500
      ) {
        return;
      }
      loadReport(true);
    },
  });

  realtimeClientIdRef.current = realtime.clientId;
  broadcastSyncRef.current = realtime.broadcastSync;
  markLocalEditRef.current = realtime.markLocalEdit;

  const scheduleAutoSave = useCallback(() => {
    hasUnsavedLocalEditsRef.current = true;
    lastUserEditTimeRef.current = Date.now();
    markLocalEditRef.current?.();
    autoSave.markDirtyAndSchedule();
  }, [autoSave.markDirtyAndSchedule]);

  const handleScopeSwitch = useCallback(
    async (applyChange: () => void) => {
      if (hasUnsavedLocalEditsRef.current || autoSave.isDirtyRef.current) {
        await autoSave.flush();
      } else {
        autoSave.cancel();
      }
      activeFocusedCellRef.current = null;
      lastSavedPayloadRef.current = "";
      hasUnsavedLocalEditsRef.current = false;
      deletedEntryIdsRef.current.clear();
      applyChange();
    },
    [autoSave]
  );

  useEffect(() => {
    hasUnsavedLocalEditsRef.current = false;
    deletedEntryIdsRef.current.clear();
    autoSaveResetRef.current(null);
    loadReport(false);
  }, [loadReport]);

  // Sleep wake-up catch-up (silent background refresh)
  useEffect(() => {
    const handleVisibilityOrFocus = () => {
      if (
        document.visibilityState === "visible" &&
        !autoSave.isAutoSaving &&
        !autoSave.isDirtyRef.current &&
        Date.now() - lastUserEditTimeRef.current >= 2500
      ) {
        loadReport(true);
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityOrFocus);
    window.addEventListener("focus", handleVisibilityOrFocus);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
      window.removeEventListener("focus", handleVisibilityOrFocus);
    };
  }, [loadReport, autoSave.isAutoSaving, autoSave.isDirtyRef]);

  // Save handler (manual submit or silent auto-save)
  const handleSave = useCallback(
    async (
      targetStatus?: "DRAFT" | "SUBMITTED" | "APPROVED",
      silent = false,
      entriesToSave?: PrintingRawMaterialEntryItem[]
    ) => {
      if (isReadOnly || !date || !shiftName) return;

      const currentEntries = entriesToSave || entries;
      const validEntries = currentEntries.filter((e) => e.materialName && e.materialName.trim());
      const hasAnyData =
        validEntries.length > 0 ||
        Boolean(operatorName.trim()) ||
        Boolean(supervisorName.trim()) ||
        Boolean(remarks.trim());

      if (!hasAnyData && (!targetStatus || targetStatus === "DRAFT")) return;

      if (targetStatus === "SUBMITTED" && validEntries.length === 0) {
        toast.error("Please add at least one raw material consumption entry before submitting");
        return;
      }

      const newStatus = targetStatus || status;

      const currentPayload = {
        date,
        shiftName,
        machineNo,
        operatorName: operatorName.trim() || undefined,
        supervisorName: supervisorName.trim() || undefined,
        totalPrintMtrs,
        totalConsumedLitre: totals.totalConsumedLitre,
        totalConsumedKg: totals.totalConsumedKg,
        overallMileage: totals.overallMileage,
        status: newStatus,
        remarks: remarks.trim() || undefined,
        entries: validEntries,
      };

      const serialized = serializePrintingRawMaterialPayload(currentPayload, validEntries);
      if (silent && serialized === lastSavedPayloadRef.current) {
        return;
      }

      if (!silent) setSaving(true);

      try {
        const payloadWithMeta = {
          ...currentPayload,
          clientId: realtime.clientId,
          deletedEntryIds: Array.from(deletedEntryIdsRef.current),
        };

        const res = await fetch("/api/production/printing/raw-materials", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payloadWithMeta),
        });

        if (!res.ok) {
          const err = await res.json();
          throw new Error(err.error || "Failed to save raw material report");
        }

        setStatus(newStatus);
        lastSavedPayloadRef.current = serialized;
        hasUnsavedLocalEditsRef.current = false;
        deletedEntryIdsRef.current.clear();
        autoSave.reset(new Date());

        broadcastSyncRef.current?.({
          action: newStatus === "SUBMITTED" ? "SUBMIT" : "SAVE",
          date,
          shift: shiftName,
        });

        if (!silent) {
          toast.success(
            newStatus === "SUBMITTED"
              ? "Raw material report submitted successfully!"
              : "Raw material report saved successfully"
          );
        }
      } catch (err) {
        console.error("Printing raw material auto-save error:", err);
        const errMsg = err instanceof Error ? err.message : "Auto-save failed";
        if (!silent) toast.error(errMsg);
      } finally {
        setSaving(false);
      }
    },
    [
      date,
      shiftName,
      machineNo,
      entries,
      status,
      operatorName,
      supervisorName,
      totalPrintMtrs,
      totals,
      remarks,
      realtime.clientId,
      isReadOnly,
      autoSave,
    ]
  );

  // Handle row change
  const handleEntryChange = useCallback(
    (
      index: number,
      field: keyof PrintingRawMaterialEntryItem,
      value: PrintingRawMaterialEntryItem[keyof PrintingRawMaterialEntryItem]
    ) => {
      scheduleAutoSave();
      setEntries((prev) => {
        const next = [...prev];
        const row = { ...next[index], [field]: value };

        // If material selected from master, autofill unit and factor
        if (field === "materialName") {
          const match = masterMaterials.find(
            (m) => m.name.toLowerCase() === String(value).trim().toLowerCase()
          );
          if (match) {
            row.rawMaterialId = match.id;
            row.unit = match.unit || "LITRE";
            row.conversionFactor = match.conversionFactor || 0.82;
          }
        }

        next[index] = row;
        return next;
      });
    },
    [masterMaterials, scheduleAutoSave]
  );

  const addRow = useCallback(
    (presetMaterial?: PrintingRawMaterialMasterItem) => {
      scheduleAutoSave();
      setEntries((prev) => {
        if (presetMaterial) {
          const firstBlankIdx = prev.findIndex((r) => !isPrintingRmRowPopulated(r));
          if (firstBlankIdx !== -1) {
            const next = [...prev];
            next[firstBlankIdx] = createBlankPrintingRmRow(firstBlankIdx + 1, presetMaterial);
            return next;
          }
        }
        return [...prev, createBlankPrintingRmRow(prev.length + 1, presetMaterial)];
      });
    },
    [scheduleAutoSave]
  );

  const removeRow = useCallback(
    (index: number) => {
      scheduleAutoSave();
      setEntries((prev) => {
        const target = prev[index];
        if (target) {
          if (target.id) deletedEntryIdsRef.current.add(target.id);
          if (target.rawMaterialId) deletedEntryIdsRef.current.add(target.rawMaterialId);
          if (target.materialName) deletedEntryIdsRef.current.add(target.materialName.trim().toUpperCase());
          deletedEntryIdsRef.current.add(getPrintingRawMaterialRowKey(target, index));
        }
        const filtered = prev.filter((_, i) => i !== index);
        return ensureStarterPrintingRmRows(
          filtered,
          filtered.length === 0 ? DEFAULT_PRINTING_RM_STARTER_ROWS : 0
        );
      });
    },
    [scheduleAutoSave]
  );

  const reportDataForPrint: PrintingRawMaterialReportData = useMemo(() => {
    return {
      date,
      shiftName,
      machineNo,
      operatorName,
      supervisorName,
      totalPrintMtrs,
      totalConsumedLitre: totals.totalConsumedLitre,
      totalConsumedKg: totals.totalConsumedKg,
      overallMileage: totals.overallMileage,
      status,
      remarks,
      entries: calculatedEntries.filter(isPrintingRmRowPopulated),
    };
  }, [date, shiftName, machineNo, operatorName, supervisorName, totalPrintMtrs, totals, status, remarks, calculatedEntries]);

  return (
    <div className="space-y-6">
      {/* Control Header Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-100 pb-5">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-primary">
                Printing & Conversion
              </span>
              <span
                className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${status === "APPROVED"
                    ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                    : status === "SUBMITTED"
                      ? "bg-blue-50 text-blue-700 border border-blue-200"
                      : "bg-amber-50 text-amber-700 border border-amber-200"
                  }`}
              >
                {status}
              </span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 mt-1">
              Raw Material Consumption Entry
            </h1>
          </div>

          <div className="flex flex-col items-end gap-2 shrink-0">
            <div className="flex items-center justify-end gap-2 whitespace-nowrap">
              <RealtimeSyncBadge
                isConnected={realtime.isConnected}
                lastUpdatedBy={realtime.lastUpdatedBy}
                lastUpdatedAt={realtime.lastUpdatedAt}
                lastAction={realtime.lastAction}
                isSelfUpdate={realtime.isSelfUpdate}
              />
              <AutoSaveStatusPill
                autoSaving={isAutoSaving}
                lastAutoSavedAt={lastSavedAt}
                saveError={autoSaveError}
                onRetry={() => {
                  void autoSave.flush();
                }}
                savedPrefix="All saved"
              />
            </div>

            <div className="flex items-center justify-end gap-2 whitespace-nowrap shrink-0">
              <button
                onClick={() => loadReport()}
                disabled={loading}
                className="p-2 border border-slate-200 rounded-lg hover:bg-slate-50 text-slate-600 transition-colors"
                title="Refresh"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
              </button>

              <button
                type="button"
                onClick={() => setPrintModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 rounded-lg text-xs font-semibold shadow-xs transition-colors"
              >
                <Printer className="w-4 h-4 text-slate-500" />
                Print Report
              </button>

              {!isReadOnly && (
                <button
                  type="button"
                  onClick={() => handleSave("SUBMITTED")}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-semibold shadow-xs transition-colors"
                >
                  {saving ? <RefreshCw className="w-4 h-4 animate-spin" /> : <FileCheck className="w-4 h-4" />}
                  Submit Report
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Filters and Meta Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4 pt-4">
          <div>
            <label className="block text-xs font-semibold uppercase text-slate-600 mb-1 flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5 text-slate-400" /> Date
            </label>
            <input
              type="date"
              value={date}
              onChange={(e) => {
                const next = e.target.value;
                void handleScopeSwitch(() => setDate(next));
              }}
              className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md focus:ring-2 focus:ring-primary/20 focus:border-primary font-medium"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase text-slate-600 mb-1 flex items-center gap-1">
              <Clock className="w-3.5 h-3.5 text-slate-400" /> Shift
            </label>
            <select
              value={shiftName}
              onChange={(e) => {
                const next = e.target.value;
                void handleScopeSwitch(() => setShiftName(next));
              }}
              className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md focus:ring-2 focus:ring-primary/20 focus:border-primary bg-white font-medium"
            >
              <option value="Day Shift">Day Shift</option>
              <option value="Night Shift">Night Shift</option>
              <option value="General Shift">General Shift</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase text-slate-600 mb-1 flex items-center gap-1">
              <Printer className="w-3.5 h-3.5 text-slate-400" /> Machine
            </label>
            <div className="grid grid-cols-2 gap-1 bg-slate-100 p-1 rounded-md border border-slate-200 h-[34px]">
              {(["Machine-1", "Machine-2"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    if (machineNo !== m) {
                      void handleScopeSwitch(() => setMachineNo(m));
                    }
                  }}
                  className={`rounded text-xs font-bold transition-colors cursor-pointer ${
                    machineNo === m
                      ? "bg-slate-900 text-white shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {m === "Machine-1" ? "Machine 1" : "Machine 2"}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase text-slate-600 mb-1 flex items-center gap-1">
              <User className="w-3.5 h-3.5 text-slate-400" /> Machine Operator
            </label>
            <UniversalPersonnelInput
              type="operator"
              section="PRINTING"
              disabled={isReadOnly}
              value={operatorName}
              onChange={(name) => {
                setOperatorName(name);
                scheduleAutoSave();
              }}
              placeholder="Select operator..."
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase text-slate-600 mb-1 flex items-center gap-1">
              <User className="w-3.5 h-3.5 text-slate-400" /> Shift Supervisor
            </label>
            <UniversalPersonnelInput
              type="supervisor"
              disabled={isReadOnly}
              value={supervisorName}
              onChange={(name) => {
                setSupervisorName(name);
                scheduleAutoSave();
              }}
              placeholder="Select supervisor..."
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase text-slate-600 mb-1 flex items-center justify-between">
              <span className="flex items-center gap-1">
                <Gauge className="w-3.5 h-3.5 text-slate-400" /> Printed Metres
              </span>
              <span className="text-[10px] text-primary font-normal">Daily Report Sync</span>
            </label>
            <div className="relative">
              <input
                type="number"
                min="0"
                disabled={isReadOnly}
                value={totalPrintMtrs}
                onChange={(e) => {
                  setTotalPrintMtrs(Number(e.target.value) || 0);
                  scheduleAutoSave();
                }}
                className="w-full px-3 py-1.5 text-sm font-bold font-mono text-blue-700 bg-blue-50/40 border border-blue-200 rounded-md focus:ring-2 focus:ring-primary/20 disabled:opacity-60 disabled:cursor-not-allowed"
              />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-blue-500 font-medium">
                mtrs
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* KPI Overview Tiles */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium uppercase tracking-wider">
            <span>Production Base Length</span>
            <Gauge className="w-4 h-4 text-blue-600" />
          </div>
          <div className="text-2xl font-black text-slate-900 font-mono mt-2">
            {totals.totalPrintMtrs.toLocaleString()} <span className="text-xs font-normal text-slate-500">m</span>
          </div>
          <div className="text-xs text-slate-500 mt-1">Used for mileage calculation</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium uppercase tracking-wider">
            <span>Total Inks/Solvent (L)</span>
            <Droplets className="w-4 h-4 text-indigo-600" />
          </div>
          <div className="text-2xl font-black text-indigo-700 font-mono mt-2">
            {totals.totalConsumedLitre.toFixed(2)} <span className="text-xs font-normal text-indigo-400">L</span>
          </div>
          <div className="text-xs text-slate-500 mt-1">Liquid consumption</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium uppercase tracking-wider">
            <span>Total Weight (Kg)</span>
            <Scale className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-2xl font-black text-emerald-700 font-mono mt-2">
            {totals.totalConsumedKg.toFixed(2)} <span className="text-xs font-normal text-emerald-400">kg</span>
          </div>
          <div className="text-xs text-slate-500 mt-1">Calculated via 0.82 density factor</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium uppercase tracking-wider">
            <span>Overall Mileage</span>
            <Sparkles className="w-4 h-4 text-purple-600" />
          </div>
          <div className="text-2xl font-black text-purple-700 font-mono mt-2">
            {totals.overallMileage.toLocaleString()} <span className="text-xs font-normal text-purple-400">m/kg</span>
          </div>
          <div className="text-xs text-slate-500 mt-1">Metres printed per kg consumed</div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* DESKTOP VIEW: 10-Column Matrix Table (100% Preserved)                     */}
      {/* ========================================================================= */}
      <div className="hidden md:block">
        <div
          className={
            isFullscreen
              ? "fixed inset-0 z-50 bg-white flex flex-col p-4 md:p-6 overflow-hidden shadow-2xl"
              : "bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs"
          }
        >
          <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setIsFullscreen((p) => !p)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 shadow-2xs cursor-pointer transition-colors"
                title={isFullscreen ? "Collapse sheet (Esc)" : "Expand sheet to fullscreen"}
              >
                {isFullscreen ? (
                  <>
                    <Minimize2 className="w-3.5 h-3.5 text-primary" />
                    <span>Collapse</span>
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-3.5 h-3.5 text-primary" />
                    <span>Expand</span>
                  </>
                )}
              </button>
              <Droplets className="w-5 h-5 text-primary" />
              <h2 className="font-bold text-slate-900 text-sm md:text-base">
                Printing Raw Material Entries ({machineNo === "Machine-2" ? "Machine 2" : "Machine 1"})
              </h2>
            </div>

            {!isReadOnly && (
              <div className="flex flex-wrap items-center gap-2">
                {/* Quick Add from Master Chips */}
                {masterMaterials.slice(0, 3).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => addRow(m)}
                    className="hidden sm:inline-flex items-center gap-1 text-[11px] font-semibold bg-white border border-slate-200 hover:border-slate-300 text-slate-700 px-2.5 py-1 rounded-md transition-colors"
                  >
                    <Plus className="w-3 h-3 text-slate-400" />
                    {m.name}
                  </button>
                ))}

                <button
                  type="button"
                  onClick={() => addRow()}
                  className="inline-flex items-center gap-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold px-3 py-1.5 rounded-lg shadow-xs transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Raw Material
                </button>
              </div>
            )}
          </div>

          <div className={isFullscreen ? "flex-1 overflow-auto" : "overflow-x-auto"}>
            <fieldset disabled={isReadOnly} className="border-0 p-0 m-0 min-w-0 block">
            <table className="w-full text-left text-xs text-slate-700">
              <thead className="bg-slate-100/70 border-b border-slate-200 text-slate-600 font-bold uppercase tracking-wider">
                <tr>
                  <th className="px-3 py-3 w-10 text-center">#</th>
                  <th className="px-3 py-3 min-w-[200px]">Raw Material (Inks / Solvents)</th>
                  <th className="px-3 py-3 w-28 text-center">Unit</th>
                  <th className="px-3 py-3 w-32 text-right">Consumed (L / Kg)</th>
                  <th className="px-3 py-3 w-24 text-center">Factor</th>
                  <th className="px-3 py-3 w-32 text-right bg-blue-50/30">Consumed (Kg)</th>
                  <th className="px-3 py-3 w-28 text-right bg-purple-50/30">Ratio (%)</th>
                  <th className="px-3 py-3 w-36 text-right bg-emerald-50/30">Mileage (m/kg)</th>
                  <th className="px-3 py-3 min-w-[150px]">Remarks</th>
                  <th className="px-3 py-3 w-12 text-center"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {calculatedEntries.map((row, index) => {
                    const rowKey = getPrintingRawMaterialRowKey(row, index);
                    const isLitre = (row.unit || "LITRE").toUpperCase() === "LITRE";

                    return (
                      <tr key={index} className="hover:bg-slate-50/60 transition-colors">
                        <td className="px-3 py-2 text-center font-bold text-slate-400">
                          {index + 1}
                        </td>

                        {/* Material Select / Input */}
                        <td className="px-3 py-2">
                          <div className="relative">
                            <input
                              type="text"
                              list={`materials-list-${index}`}
                              placeholder="Select or enter material name..."
                              value={row.materialName}
                              onChange={(e) => handleEntryChange(index, "materialName", e.target.value)}
                              onFocus={() => setFocusedCell(rowKey, "materialName")}
                              onBlur={() => clearFocusedCell()}
                              className="w-full px-2.5 py-1.5 text-xs font-semibold text-slate-900 border border-slate-200 rounded-md focus:ring-1 focus:ring-primary"
                            />
                            <datalist id={`materials-list-${index}`}>
                              {masterMaterials.map((m) => (
                                <option key={m.id} value={m.name}>
                                  {m.category} · {m.unit}
                                </option>
                              ))}
                            </datalist>
                          </div>
                        </td>

                        {/* Unit Select */}
                        <td className="px-3 py-2 text-center">
                          <select
                            value={row.unit || "LITRE"}
                            onChange={(e) => handleEntryChange(index, "unit", e.target.value)}
                            onFocus={() => setFocusedCell(rowKey, "unit")}
                            onBlur={() => clearFocusedCell()}
                            className="px-2 py-1 text-xs border border-slate-200 rounded-md bg-white font-mono"
                          >
                            <option value="LITRE">LITRE</option>
                            <option value="KG">KG</option>
                          </select>
                        </td>

                        {/* Consumed in original unit */}
                        <td className="px-3 py-2 text-right">
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            placeholder="0.00"
                            value={isLitre ? row.consumedLitre || "" : row.consumedKg || ""}
                            onChange={(e) => {
                              const val = Number(e.target.value) || 0;
                              if (isLitre) {
                                handleEntryChange(index, "consumedLitre", val);
                              } else {
                                handleEntryChange(index, "consumedKg", val);
                              }
                            }}
                            onFocus={() => setFocusedCell(rowKey, isLitre ? "consumedLitre" : "consumedKg")}
                            onBlur={() => clearFocusedCell()}
                            className="w-full text-right px-2 py-1 text-xs font-mono font-bold text-blue-700 border border-slate-200 rounded-md focus:ring-1 focus:ring-primary"
                          />
                        </td>

                        {/* Density Factor */}
                        <td className="px-3 py-2 text-center">
                          {isLitre ? (
                            <input
                              type="number"
                              step="0.01"
                              min="0.1"
                              max="5"
                              value={row.conversionFactor ?? 0.82}
                              onChange={(e) =>
                                handleEntryChange(index, "conversionFactor", Number(e.target.value) || 0.82)
                              }
                              onFocus={() => setFocusedCell(rowKey, "conversionFactor")}
                              onBlur={() => clearFocusedCell()}
                              className="w-16 text-center px-1 py-1 text-xs font-mono text-slate-600 border border-slate-200 rounded-md"
                            />
                          ) : (
                            <span className="text-slate-400 font-mono text-xs">—</span>
                          )}
                        </td>

                        {/* Consumed (Kg) */}
                        <td className="px-3 py-2 text-right bg-blue-50/20">
                          <span className="font-mono text-xs font-bold text-emerald-700">
                            {(Number(row.consumedKg) || 0).toFixed(2)} kg
                          </span>
                        </td>

                        {/* Ratio (%) */}
                        <td className="px-3 py-2 text-right bg-purple-50/20">
                          <span className="font-mono text-xs font-bold text-purple-700">
                            {(Number(row.ratioPercent) || 0) > 0 ? `${Number(row.ratioPercent).toFixed(1)}%` : "—"}
                          </span>
                        </td>

                        {/* Mileage (m/kg) */}
                        <td className="px-3 py-2 text-right bg-emerald-50/20">
                          <span className="font-mono text-xs font-extrabold text-blue-800">
                            {(Number(row.mileage) || 0) > 0
                              ? `${Number(row.mileage).toLocaleString()} m/kg`
                              : "—"}
                          </span>
                        </td>

                        {/* Remarks */}
                        <td className="px-3 py-2">
                          <input
                            type="text"
                            placeholder="Notes..."
                            value={row.remarks || ""}
                            onChange={(e) => handleEntryChange(index, "remarks", e.target.value)}
                            onFocus={() => setFocusedCell(rowKey, "remarks")}
                            onBlur={() => clearFocusedCell()}
                            className="w-full px-2 py-1 text-xs border border-slate-200 rounded-md"
                          />
                        </td>

                        {/* Delete Action */}
                        <td className="px-3 py-2 text-center">
                          {!isReadOnly && canDelete && (
                            <button
                              type="button"
                              onClick={() => removeRow(index)}
                              className="p-1 text-slate-400 hover:text-red-600 transition-colors"
                              title="Remove material"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                }

                {/* Total Aggregate Row */}
                {calculatedEntries.some(isPrintingRmRowPopulated) && (
                  <tr className="bg-slate-100 font-bold border-t-2 border-slate-300">
                    <td colSpan={3} className="px-3 py-3 text-right uppercase tracking-wider text-slate-800">
                      Grand Totals:
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-blue-700 text-xs font-extrabold">
                      {totals.totalConsumedLitre.toFixed(2)} L
                    </td>
                    <td className="px-3 py-3 text-center text-xs font-mono text-slate-500">—</td>
                    <td className="px-3 py-3 text-right font-mono text-emerald-800 text-sm font-black bg-blue-50/40">
                      {totals.totalConsumedKg.toFixed(2)} kg
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-purple-800 text-xs font-bold bg-purple-50/40">
                      {totals.totalConsumedKg > 0 ? "100.0%" : "—"}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-blue-900 text-sm font-black bg-emerald-50/40">
                      {totals.overallMileage.toLocaleString()} m/kg
                    </td>
                    <td colSpan={2}></td>
                  </tr>
                )}
              </tbody>
            </table>
            </fieldset>
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* MOBILE VIEW: Touch-First Material Consumption Cards                       */}
      {/* ========================================================================= */}
      <div className="block md:hidden space-y-3">
        {/* Quick Material Presets Bar */}
        <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-xs space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
              <Droplets className="w-4 h-4 text-primary" />
              {calculatedEntries.filter(isPrintingRmRowPopulated).length} Materials Tracked
            </span>
            {!isReadOnly && (
              <button
                type="button"
                data-testid="mobile-add-material"
                onClick={() => addRow()}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-bold shadow-xs active:scale-95"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Material
              </button>
            )}
          </div>

          {/* Quick presets chips */}
          {!isReadOnly && masterMaterials.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pt-1 no-scrollbar">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider whitespace-nowrap">
                Quick Add:
              </span>
              {masterMaterials.slice(0, 5).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => addRow(m)}
                  className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-50 border border-slate-200 text-slate-700 whitespace-nowrap hover:bg-slate-100 active:scale-95 transition-all"
                >
                  + {m.name}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Entries List */}
        <fieldset disabled={isReadOnly} className="space-y-3 border-0 p-0 m-0 min-w-0 block">
        {calculatedEntries.filter(isPrintingRmRowPopulated).length === 0 ? (
          <div className="p-8 text-center bg-white rounded-xl border border-slate-200 text-slate-400 text-xs">
            <Droplets className="w-8 h-8 mx-auto mb-2 text-slate-300" />
            No raw materials added yet. Tap &quot;Add Material&quot; or select a quick preset above.
          </div>
        ) : (
          calculatedEntries
            .map((row, index) => ({ row, index }))
            .filter(({ row }) => isPrintingRmRowPopulated(row))
            .map(({ row, index }) => {
            const rowKey = getPrintingRawMaterialRowKey(row, index);
            const isLitre = (row.unit || "LITRE").toUpperCase() === "LITRE";

            return (
              <div
                key={index}
                className="bg-white rounded-xl border border-slate-200 shadow-xs p-3.5 space-y-3"
              >
                {/* Header: Sequence & Material Name */}
                <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                  <div className="flex items-center gap-2 flex-1 min-w-0">
                    <span className="w-5 h-5 rounded-md bg-purple-100 text-purple-800 text-[11px] font-bold flex items-center justify-center shrink-0">
                      {index + 1}
                    </span>
                    <div className="flex-1 min-w-0">
                      <input
                        type="text"
                        list={`mobile-mat-list-${index}`}
                        placeholder="Material name (ink / solvent)..."
                        value={row.materialName}
                        onChange={(e) => handleEntryChange(index, "materialName", e.target.value)}
                        onFocus={() => setFocusedCell(rowKey, "materialName")}
                        onBlur={() => clearFocusedCell()}
                        className="w-full px-2 py-1 text-xs font-bold text-slate-900 border border-slate-200 rounded-md focus:ring-1 focus:ring-primary"
                      />
                      <datalist id={`mobile-mat-list-${index}`}>
                        {masterMaterials.map((m) => (
                          <option key={m.id} value={m.name}>
                            {m.category} · {m.unit}
                          </option>
                        ))}
                      </datalist>
                    </div>
                  </div>

                  {/* Unit Selector */}
                  <select
                    value={row.unit || "LITRE"}
                    onChange={(e) => handleEntryChange(index, "unit", e.target.value)}
                    onFocus={() => setFocusedCell(rowKey, "unit")}
                    onBlur={() => clearFocusedCell()}
                    className="px-2 py-1 text-xs border border-slate-200 rounded-md bg-slate-50 font-bold text-slate-700 shrink-0"
                  >
                    <option value="LITRE">Litre</option>
                    <option value="KG">Kg</option>
                  </select>
                </div>

                {/* Input Fields Grid */}
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="text-[10px] font-bold text-blue-700 block mb-0.5">
                      Consumed ({row.unit || "LITRE"})
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      placeholder="0.00"
                      value={isLitre ? row.consumedLitre || "" : row.consumedKg || ""}
                      onChange={(e) => {
                        const val = Number(e.target.value) || 0;
                        if (isLitre) {
                          handleEntryChange(index, "consumedLitre", val);
                        } else {
                          handleEntryChange(index, "consumedKg", val);
                        }
                      }}
                      onFocus={() => setFocusedCell(rowKey, isLitre ? "consumedLitre" : "consumedKg")}
                      onBlur={() => clearFocusedCell()}
                      className="w-full px-2.5 py-1.5 text-xs font-mono font-bold text-blue-700 border border-blue-200 bg-blue-50/20 rounded-md focus:ring-1 focus:ring-primary"
                    />
                  </div>

                  <div>
                    <label className="text-[10px] font-bold text-slate-600 block mb-0.5">
                      {isLitre ? "Density Factor (kg/L)" : "Unit Type"}
                    </label>
                    {isLitre ? (
                      <input
                        type="number"
                        step="0.01"
                        min="0.1"
                        max="5"
                        value={row.conversionFactor ?? 0.82}
                        onChange={(e) =>
                          handleEntryChange(index, "conversionFactor", Number(e.target.value) || 0.82)
                        }
                        onFocus={() => setFocusedCell(rowKey, "conversionFactor")}
                        onBlur={() => clearFocusedCell()}
                        className="w-full px-2.5 py-1.5 text-xs font-mono text-slate-700 border border-slate-200 rounded-md"
                      />
                    ) : (
                      <div className="h-8 px-2.5 flex items-center bg-slate-50 border border-slate-200 rounded-md text-xs font-mono text-slate-500">
                        Direct (1:1 kg)
                      </div>
                    )}
                  </div>
                </div>

                {/* Live Computed Metrics Strip */}
                <div className="grid grid-cols-3 gap-2 bg-slate-50/80 p-2 rounded-lg border border-slate-100 text-center">
                  <div>
                    <span className="text-[9px] uppercase font-bold text-emerald-700 block">Weight</span>
                    <span className="text-xs font-extrabold text-emerald-950 font-mono">
                      {(Number(row.consumedKg) || 0).toFixed(2)} kg
                    </span>
                  </div>
                  <div>
                    <span className="text-[9px] uppercase font-bold text-purple-700 block">Recipe %</span>
                    <span className="text-xs font-extrabold text-purple-950 font-mono">
                      {(Number(row.ratioPercent) || 0) > 0 ? `${Number(row.ratioPercent).toFixed(1)}%` : "—"}
                    </span>
                  </div>
                  <div>
                    <span className="text-[9px] uppercase font-bold text-blue-700 block">Mileage</span>
                    <span className="text-xs font-extrabold text-blue-950 font-mono truncate block">
                      {(Number(row.mileage) || 0) > 0 ? `${Number(row.mileage).toLocaleString()} m/kg` : "—"}
                    </span>
                  </div>
                </div>

                {/* Remarks & Delete Row */}
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="text"
                    placeholder="Batch notes..."
                    value={row.remarks || ""}
                    onChange={(e) => handleEntryChange(index, "remarks", e.target.value)}
                    onFocus={() => setFocusedCell(rowKey, "remarks")}
                    onBlur={() => clearFocusedCell()}
                    className="flex-1 px-2.5 py-1 text-xs border border-slate-200 rounded-md text-slate-600"
                  />
                  {!isReadOnly && canDelete && (
                    <button
                      type="button"
                      onClick={() => removeRow(index)}
                      className="p-1.5 text-slate-400 hover:text-rose-600 border border-slate-200 rounded-md"
                      title="Delete item"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
        </fieldset>

        {/* Grand Total Footer Card */}
        {calculatedEntries.length > 0 && (
          <div className="bg-slate-900 text-white rounded-xl p-3.5 space-y-2">
            <span className="text-[10px] uppercase font-extrabold tracking-wider text-slate-400 block">
              Shift Consumption Summary
            </span>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="bg-slate-800/80 p-2 rounded-lg">
                <span className="text-[9px] uppercase font-bold text-blue-400 block">Total Volume</span>
                <span className="text-xs font-black font-mono">{totals.totalConsumedLitre.toFixed(1)} L</span>
              </div>
              <div className="bg-slate-800/80 p-2 rounded-lg">
                <span className="text-[9px] uppercase font-bold text-emerald-400 block">Total Weight</span>
                <span className="text-xs font-black font-mono">{totals.totalConsumedKg.toFixed(1)} kg</span>
              </div>
              <div className="bg-slate-800/80 p-2 rounded-lg">
                <span className="text-[9px] uppercase font-bold text-purple-400 block">Avg Mileage</span>
                <span className="text-xs font-black font-mono truncate block">{totals.overallMileage.toLocaleString()} m/kg</span>
              </div>
            </div>
          </div>
        )}

        {/* Mobile Action Controls */}
        <div className="pt-2 space-y-2">
          {!isReadOnly && (
            <>
              <button
                type="button"
                onClick={() => addRow()}
                className="w-full h-11 rounded-xl border border-dashed border-primary/50 text-primary hover:bg-primary/5 font-bold text-xs flex items-center justify-center gap-2"
              >
                <Plus className="h-4 w-4" />
                + Add Another Material
              </button>

              <button
                type="button"
                onClick={() => handleSave("SUBMITTED")}
                disabled={saving}
                className="w-full h-11 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-xs"
              >
                {saving ? <RefreshCw className="w-4 h-4 animate-spin" /> : <FileCheck className="w-4 h-4" />}
                Submit Raw Material Report
              </button>
            </>
          )}

          {autoSaveError && (
            <button
              type="button"
              onClick={() => {
                void autoSave.flush();
              }}
              className="w-full h-10 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-semibold text-xs flex items-center justify-center gap-1.5"
            >
              Retry Auto-save
            </button>
          )}

          <div className="grid grid-cols-1 gap-2">
            <button
              type="button"
              onClick={() => setPrintModalOpen(true)}
              className="h-10 rounded-xl border border-slate-200 text-sky-700 font-semibold text-xs flex items-center justify-center gap-1.5"
            >
              <Printer className="h-4 w-4" />
              Print Report
            </button>
          </div>
        </div>
      </div>

      {/* Remarks Section */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs">
        <label className="block text-xs font-semibold uppercase text-slate-700 mb-1">
          Shift Consumption Notes / Solvent Mix Rationale
        </label>
        <textarea
          rows={2}
          disabled={isReadOnly}
          placeholder="State any temperature / viscosity adjustments, shade changeover flushing, or machine idle remarks..."
          value={remarks}
          onChange={(e) => {
            setRemarks(e.target.value);
            scheduleAutoSave();
          }}
          className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:ring-2 focus:ring-primary/20 focus:border-primary disabled:opacity-60"
        />
      </div>

      {/* Print Preview Modal */}
      <PrintingRawMaterialPrintModal
        open={printModalOpen}
        onOpenChange={setPrintModalOpen}
        data={reportDataForPrint}
      />
    </div>
  );
}
