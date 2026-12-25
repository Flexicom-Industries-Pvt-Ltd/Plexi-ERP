"use client";

import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { format } from "date-fns";
import {
  Printer,
  FileSpreadsheet,
  Plus,
  Trash2,
  Maximize2,
  Minimize2,
  Calendar as CalendarIcon,
  Clock,
  User,
  Shield,
  CheckCircle2,
  RotateCcw,
  Sparkles,
  Building,
  Check,
  Loader2,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import { toast } from "sonner";
import {
  AvailablePrintingRoll,
  calculatePrintingRow,
  computePrintingTotals,
  PartyPrintingDetailItem,
  PrintingDailyReportData,
  PrintingReportItem,
} from "@/lib/printing/printing-types";
import {
  FocusedPrintingReportCell,
  getPrintingReportRowKey,
  reconcileServerPrintingReportEntries,
  serializePrintingReportPayload,
} from "@/lib/printing/printing-daily-report-google-docs-sync";
import { exportPrintingReportExcel } from "@/lib/printing/printing-export";
import dynamic from "next/dynamic";
import { UniversalQualityInput } from "@/components/ui/UniversalQualityInput";
import { UniversalPersonnelInput } from "@/components/ui/UniversalPersonnelInput";
import { UniversalShiftSelector } from "@/components/production/UniversalShiftSelector";
import { useModulePermissions } from "@/components/providers/PermissionsProvider";
import { useProductionRealtime } from "@/hooks/useProductionRealtime";
import { RealtimeSyncBadge } from "@/components/production/RealtimeSyncBadge";
import { AutoSaveStatusPill } from "@/components/production/AutoSaveStatusPill";
import { useDebouncedAutoSave } from "@/hooks/useDebouncedAutoSave";

const PrintingReportPrintModal = dynamic(
  () => import("./PrintingReportPrintModal").then((m) => m.PrintingReportPrintModal),
  { ssr: false }
);

function createEmptyRow(seq: number): PrintingReportItem {
  return {
    sequence: seq,
    companyName: "",
    unitName: "",
    grade: "",
    targetProductionMtrs: "",
    drumSize: "",
    quality: "",
    rollNumber: "",
    loomNumber: "",
    productionMeter: "",
    netWeight: "",
    avgWeight: "",
    printMeter: "",
    remarks: "",
  };
}

export function PrintingDailyReportClient() {
  const { canWrite, canDelete } = useModulePermissions(["PRINTING", "PRODUCTION"]);
  const [date, setDate] = useState<string>(format(new Date(), "yyyy-MM-dd"));
  const [shiftName, setShiftName] = useState<string>("Day Shift");
  // Machine No is removed from UI as requested, defaults to "Machine-1" under the hood
  const machineNo = "Machine-1";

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
    if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) setDate(d);
    if (s) setShiftName(s);
  }, []);
  const [remarks, setRemarks] = useState<string>("");

  // Start with clean blank rows as requested (no dummy prefill data)
  const [entries, setEntries] = useState<PrintingReportItem[]>(() => [
    createEmptyRow(1),
    createEmptyRow(2),
    createEmptyRow(3),
    createEmptyRow(4),
    createEmptyRow(5),
  ]);

  const [loading, setLoading] = useState<boolean>(true);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [isPrintModalOpen, setIsPrintModalOpen] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [expandedRows, setExpandedRows] = useState<Record<number, boolean>>({ 0: true });

  const toggleExpandRow = (idx: number) => {
    setExpandedRows((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  const expandAllRows = () => {
    const all: Record<number, boolean> = {};
    calculatedRows.forEach((_, idx) => {
      all[idx] = true;
    });
    setExpandedRows(all);
  };

  const collapseAllRows = () => {
    setExpandedRows({});
  };

  // Available roll autocomplete suggestions (from circular loom roll cutting)
  const [availableRolls, setAvailableRolls] = useState<AvailablePrintingRoll[]>([]);
  const [activeRollSearchRow, setActiveRollSearchRow] = useState<number | null>(null);

  // Party Printing master suggestions (from Data Centre)
  const [partySuggestions, setPartySuggestions] = useState<PartyPrintingDetailItem[]>([]);
  const [activeCompanySearchRow, setActiveCompanySearchRow] = useState<number | null>(null);

  // Table container ref for fullscreen focus
  const tableContainerRef = useRef<HTMLDivElement>(null);
  const isInitialLoadRef = useRef<boolean>(true);
  const lastUserEditTimeRef = useRef<number>(0);
  const latestStateRef = useRef({
    date,
    shiftName,
    machineNo,
    operatorName,
    supervisorName,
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
    status,
    remarks,
    entries,
  };

  // Google Docs Concurrent Sync & Typing Isolation Refs
  const lastSavedPayloadRef = useRef<string>("");
  const hasUnsavedLocalEditsRef = useRef<boolean>(false);
  const activeFocusedCellRef = useRef<FocusedPrintingReportCell | null>(null);
  const deletedEntryIdsRef = useRef<Set<string>>(new Set());

  const [, setFocusedCellState] = useState<FocusedPrintingReportCell | null>(null);

  const setFocusedCell = useCallback((rowKey: string, field: keyof PrintingReportItem) => {
    const next = { rowKey, field };
    activeFocusedCellRef.current = next;
    setFocusedCellState(next);
  }, []);

  const clearFocusedCell = useCallback(() => {
    activeFocusedCellRef.current = null;
    setFocusedCellState(null);
  }, []);

  // Close fullscreen on Escape
  useEffect(() => {
    if (!isFullscreen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsFullscreen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isFullscreen]);

  // Fetch Party Printing master suggestions for typing search
  const fetchPartySuggestions = useCallback(async (query: string = "") => {
    try {
      const res = await fetch(`/api/data-centre/party-printing-details?search=${encodeURIComponent(query)}&limit=50`);
      if (!res.ok) return;
      const data = await res.json();
      setPartySuggestions(Array.isArray(data) ? data : []);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    fetchPartySuggestions();
  }, [fetchPartySuggestions]);

  const realtimeClientIdRef = useRef<string | undefined>(undefined);
  const broadcastSyncRef = useRef<((payload: any) => void) | null>(null);
  const markLocalEditRef = useRef<(() => void) | null>(null);

  const autoSave = useDebouncedAutoSave({
    delayMs: 1200,
    onSave: async ({ keepalive }) => {
      const current = latestStateRef.current;
      if (isReadOnlyRef.current || isInitialLoadRef.current) return "skipped";

      const hasAnyData =
        current.entries.some(
          (e) =>
            e.companyName?.trim() ||
            e.rollNumber?.trim() ||
            e.quality?.trim() ||
            Number(e.productionMeter) > 0 ||
            Number(e.netWeight) > 0 ||
            Number(e.printMeter) > 0
        ) ||
        Boolean(current.operatorName.trim()) ||
        Boolean(current.supervisorName.trim()) ||
        Boolean(current.remarks.trim());

      if (!hasAnyData && deletedEntryIdsRef.current.size === 0) return "skipped";

      const targetStatus = current.status === "SUBMITTED" ? "SUBMITTED" : "DRAFT";
      const currentPayload = serializePrintingReportPayload(
        {
          date: current.date,
          shiftName: current.shiftName,
          machineNo: current.machineNo,
          operatorName: current.operatorName,
          supervisorName: current.supervisorName,
          status: targetStatus,
          remarks: current.remarks,
        },
        current.entries
      );

      if (
        currentPayload === lastSavedPayloadRef.current &&
        deletedEntryIdsRef.current.size === 0
      ) {
        hasUnsavedLocalEditsRef.current = false;
        return "skipped";
      }

      const bodyStr = JSON.stringify({
        date: current.date,
        shiftName: current.shiftName,
        machineNo: current.machineNo,
        operatorName: current.operatorName,
        supervisorName: current.supervisorName,
        status: targetStatus,
        remarks: current.remarks,
        deletedEntryIds: Array.from(deletedEntryIdsRef.current),
        clientId: realtimeClientIdRef.current,
        entries: current.entries.map((e, idx) => ({
          ...e,
          sequence: idx + 1,
          productionMeter: Number(e.productionMeter) || 0,
          netWeight: Number(e.netWeight) || 0,
          avgWeight: Number(e.avgWeight) || 0,
          printMeter: Number(e.printMeter) || 0,
          targetProductionMtrs: e.targetProductionMtrs ? Number(e.targetProductionMtrs) : null,
        })),
      });

      const res = await fetch("/api/production/printing/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: bodyStr,
        keepalive: keepalive && bodyStr.length <= 60000,
      });

      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json.error || `Failed to save printing report (HTTP ${res.status})`);
      }

      lastSavedPayloadRef.current = currentPayload;
      hasUnsavedLocalEditsRef.current = false;
      deletedEntryIdsRef.current.clear();
      broadcastSyncRef.current?.({
        action: targetStatus === "SUBMITTED" ? "SUBMIT" : "SAVE",
        date: current.date,
        shift: current.shiftName,
      });
      return "saved";
    },
  });

  const isAutoSaving = autoSave.isAutoSaving;
  const lastSavedAt = autoSave.lastAutoSavedAt;
  const autoSaveResetRef = useRef(autoSave.reset);
  autoSaveResetRef.current = autoSave.reset;

  // Fetch report data for selected Date and Shift
  const fetchReportData = useCallback(async (silent: boolean = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await fetch(
        `/api/production/printing/reports?date=${date}&shiftName=${encodeURIComponent(
          shiftName
        )}&machineNo=${encodeURIComponent(machineNo)}&_t=${Date.now()}`
      );
      const json = await res.json();

      if (json.success && json.report) {
        const rep = json.report;
        setStatus(rep.status || "DRAFT");
        setOperatorName(rep.operatorName || "");
        setSupervisorName(rep.supervisorName || "");
        setRemarks(rep.remarks || "");

        const incomingEntries: PrintingReportItem[] = (rep.entries && rep.entries.length > 0)
          ? rep.entries.map((e: Partial<PrintingReportItem>, idx: number) => ({
              id: e.id,
              sequence: e.sequence || idx + 1,
              companyName: e.companyName || "",
              unitName: e.unitName || "",
              grade: e.grade || "",
              targetProductionMtrs: e.targetProductionMtrs ?? "",
              drumSize: e.drumSize || "",
              quality: e.quality || "",
              rollNumber: e.rollNumber || "",
              loomNumber: e.loomNumber || "",
              productionMeter: e.productionMeter ?? "",
              netWeight: e.netWeight ?? "",
              avgWeight: e.avgWeight ?? "",
              printMeter: e.printMeter ?? "",
              remarks: e.remarks || "",
            }))
          : [
              createEmptyRow(1),
              createEmptyRow(2),
              createEmptyRow(3),
              createEmptyRow(4),
              createEmptyRow(5),
            ];

        setEntries((prev) => {
          if (prev.length === 0 && !hasUnsavedLocalEditsRef.current) {
            lastSavedPayloadRef.current = serializePrintingReportPayload(rep, incomingEntries);
            return incomingEntries;
          }
          const reconciled = reconcileServerPrintingReportEntries({
            localEntries: prev,
            incomingEntries,
            focusedCell: activeFocusedCellRef.current,
            hasUnsavedLocalEdits: hasUnsavedLocalEditsRef.current,
            deletedEntryIds: deletedEntryIdsRef.current,
          });
          lastSavedPayloadRef.current = serializePrintingReportPayload(rep, incomingEntries);
          return reconciled;
        });

        autoSaveResetRef.current(rep.updatedAt ? new Date(rep.updatedAt) : new Date());
      } else {
        // No report yet: clean blank rows if no unsaved local edits
        if (!hasUnsavedLocalEditsRef.current) {
          setStatus("DRAFT");
          setOperatorName("");
          setSupervisorName("");
          setRemarks("");
          setEntries([
            createEmptyRow(1),
            createEmptyRow(2),
            createEmptyRow(3),
            createEmptyRow(4),
            createEmptyRow(5),
          ]);
          autoSaveResetRef.current(null);
        }
      }
    } catch (err) {
      if (!silent) toast.error(err instanceof Error ? err.message : "Failed to load printing report");
    } finally {
      if (!silent) {
        setLoading(false);
        isInitialLoadRef.current = false;
      }
    }
  }, [date, shiftName, machineNo]);

  const realtime = useProductionRealtime({
    module: "printing",
    sheet: "production-report",
    date,
    shift: shiftName,
    onSync: (event) => {
      // Echo suppression: Ignore notifications originating from this client session
      if (event?.clientId && event.clientId === realtimeClientIdRef.current) return;
      if (
        autoSave.isAutoSaving ||
        autoSave.isDirtyRef.current ||
        (Date.now() - lastUserEditTimeRef.current < 2500 && activeFocusedCellRef.current)
      ) {
        return;
      }
      fetchReportData(true);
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

  useEffect(() => {
    isInitialLoadRef.current = true;
    hasUnsavedLocalEditsRef.current = false;
    deletedEntryIdsRef.current.clear();
    autoSaveResetRef.current(null);
    fetchReportData(false);
  }, [fetchReportData]);

  // Catch-up upon tab wake-up (silent background refresh)
  useEffect(() => {
    const handleVisibilityOrFocusCatchup = () => {
      if (
        document.visibilityState === "visible" &&
        !autoSave.isAutoSaving &&
        !autoSave.isDirtyRef.current &&
        Date.now() - lastUserEditTimeRef.current >= 2500
      ) {
        fetchReportData(true);
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityOrFocusCatchup);
    window.addEventListener("focus", handleVisibilityOrFocusCatchup);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityOrFocusCatchup);
      window.removeEventListener("focus", handleVisibilityOrFocusCatchup);
    };
  }, [fetchReportData, autoSave.isAutoSaving, autoSave.isDirtyRef]);

  // Load available rolls from Loom roll cutting entries for autocomplete
  const fetchAvailableRolls = useCallback(async (query: string = "") => {
    try {
      const res = await fetch(`/api/production/printing/available-rolls?search=${encodeURIComponent(query)}&limit=25`);
      const json = await res.json();
      if (json.success && Array.isArray(json.rolls)) {
        setAvailableRolls(json.rolls);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    fetchAvailableRolls();
  }, [fetchAvailableRolls]);

  // Auto-Save Report to Backend
  const saveReport = useCallback(
    async (
      targetStatus: "DRAFT" | "SUBMITTED" = "DRAFT",
      silent = true,
      overrideEntries?: PrintingReportItem[]
    ) => {
      if (isReadOnly) return;
      const activeEntries = overrideEntries || entries;
      // Check if there is anything to save
      const hasAnyData = activeEntries.some(
        (e) =>
          e.companyName?.trim() ||
          e.rollNumber?.trim() ||
          e.quality?.trim() ||
          Number(e.productionMeter) > 0 ||
          Number(e.netWeight) > 0 ||
          Number(e.printMeter) > 0
      );

      if (!hasAnyData && targetStatus === "DRAFT" && deletedEntryIdsRef.current.size === 0) return;

      const currentPayload = serializePrintingReportPayload(
        {
          date,
          shiftName,
          machineNo,
          operatorName,
          supervisorName,
          status: targetStatus,
          remarks,
        },
        activeEntries
      );

      if (
        targetStatus === "DRAFT" &&
        currentPayload === lastSavedPayloadRef.current &&
        deletedEntryIdsRef.current.size === 0
      ) {
        return;
      }

      setIsSubmitting(true);
      try {
        const payload = {
          date,
          shiftName,
          machineNo,
          operatorName,
          supervisorName,
          status: targetStatus,
          remarks,
          deletedEntryIds: Array.from(deletedEntryIdsRef.current),
          clientId: realtime.clientId,
          entries: activeEntries.map((e, idx) => ({
            ...e,
            sequence: idx + 1,
            productionMeter: Number(e.productionMeter) || 0,
            netWeight: Number(e.netWeight) || 0,
            avgWeight: Number(e.avgWeight) || 0,
            printMeter: Number(e.printMeter) || 0,
            targetProductionMtrs: e.targetProductionMtrs ? Number(e.targetProductionMtrs) : null,
          })),
        };

        const res = await fetch("/api/production/printing/reports", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });

        const json = await res.json();
        if (!res.ok) throw new Error(json.error || "Failed to save printing report");

        lastSavedPayloadRef.current = currentPayload;
        hasUnsavedLocalEditsRef.current = false;
        deletedEntryIdsRef.current.clear();
        setStatus(targetStatus);
        autoSave.reset(new Date());
        broadcastSyncRef.current?.({
          action: targetStatus === "SUBMITTED" ? "SUBMIT" : "SAVE",
          date,
          shift: shiftName,
        });

        if (!silent) {
          toast.success(
            targetStatus === "SUBMITTED"
              ? "Printing report submitted for approval"
              : "Printing report saved successfully"
          );
        }
      } catch (err) {
        if (!silent) toast.error(err instanceof Error ? err.message : "Failed to save report");
      } finally {
        setIsSubmitting(false);
      }
    },
    [date, shiftName, machineNo, operatorName, supervisorName, remarks, entries, realtime.clientId, isReadOnly, autoSave]
  );

  // Handle auto-saving new company details to Data Centre Party Printing master
  const handleAutoSavePartyToDataCentre = async (row: PrintingReportItem) => {
    if (isReadOnly) return;
    const comp = row.companyName?.trim();
    if (!comp) return;

    try {
      await fetch("/api/data-centre/party-printing-details", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyName: comp,
          unitName: row.unitName?.trim() || null,
          grade: row.grade?.trim() || null,
          drumSize: row.drumSize?.trim() || null,
          targetProductionMtrs: row.targetProductionMtrs ? Number(row.targetProductionMtrs) : null,
          quality: row.quality?.trim() || null,
          isActive: true,
        }),
      });
      // Refresh local suggestions list
      fetchPartySuggestions();
    } catch {
      // background operation fails silently
    }
  };

  // Row update handlers
  const handleFieldChange = useCallback(
    (
      index: number,
      field: keyof PrintingReportItem,
      value: PrintingReportItem[keyof PrintingReportItem]
    ) => {
      scheduleAutoSave();
      setEntries((prev) => {
        const updated = [...prev];
        const current = { ...updated[index], [field]: value };
        // Recalculate avg if netWeight or productionMeter changes
        if (field === "productionMeter" || field === "netWeight") {
          updated[index] = calculatePrintingRow(current);
        } else {
          updated[index] = current;
        }
        return updated;
      });
    },
    [scheduleAutoSave]
  );

  // Select party suggestion
  const handleSelectParty = useCallback(
    (index: number, party: PartyPrintingDetailItem) => {
      scheduleAutoSave();
      setEntries((prev) => {
        const updated = [...prev];
        updated[index] = {
          ...updated[index],
          companyName: party.companyName,
          unitName: party.unitName || updated[index].unitName,
          grade: party.grade || updated[index].grade,
          drumSize: party.drumSize || updated[index].drumSize,
          targetProductionMtrs: party.targetProductionMtrs ?? updated[index].targetProductionMtrs,
          quality: party.qualityMaster?.code || party.quality || updated[index].quality,
        };
        return updated;
      });
      setActiveCompanySearchRow(null);
    },
    [scheduleAutoSave]
  );

  // Select roll autocomplete
  const handleSelectRoll = useCallback(
    (index: number, roll: AvailablePrintingRoll) => {
      scheduleAutoSave();
      setEntries((prev) => {
        const updated = [...prev];
        const withRoll = {
          ...updated[index],
          rollNumber: roll.rollNumber,
          loomNumber: String(roll.loomNumber),
          quality: roll.qualityType || updated[index].quality,
          productionMeter: roll.meter || updated[index].productionMeter,
          netWeight: roll.nettWeightKg || updated[index].netWeight,
          printMeter: roll.meter || updated[index].printMeter,
        };
        updated[index] = calculatePrintingRow(withRoll);
        return updated;
      });
      setActiveRollSearchRow(null);
    },
    [scheduleAutoSave]
  );

  const handleAddRow = useCallback(() => {
    scheduleAutoSave();
    setEntries((prev) => [...prev, createEmptyRow(prev.length + 1)]);
  }, [scheduleAutoSave]);

  const handleRemoveRow = useCallback(
    (index: number) => {
      scheduleAutoSave();
      setEntries((prev) => {
        const target = prev[index];
        if (target) {
          if (target.id) deletedEntryIdsRef.current.add(target.id);
          if (target.rollNumber) deletedEntryIdsRef.current.add(target.rollNumber.trim().toUpperCase());
          deletedEntryIdsRef.current.add(getPrintingReportRowKey(target, index));
        }
        if (prev.length <= 1) {
          return [createEmptyRow(1)];
        }
        const filtered = prev.filter((_, i) => i !== index);
        return filtered.map((item, idx) => ({ ...item, sequence: idx + 1 }));
      });
    },
    [scheduleAutoSave]
  );

  const handleResetToBlank = useCallback(() => {
    if (window.confirm("Clear all rows and reset to blank boxes?")) {
      scheduleAutoSave();
      setEntries((prev) => {
        prev.forEach((e, idx) => {
          if (e.id) deletedEntryIdsRef.current.add(e.id);
          if (e.rollNumber) deletedEntryIdsRef.current.add(e.rollNumber.trim().toUpperCase());
          deletedEntryIdsRef.current.add(getPrintingReportRowKey(e, idx));
        });
        return [
          createEmptyRow(1),
          createEmptyRow(2),
          createEmptyRow(3),
          createEmptyRow(4),
          createEmptyRow(5),
        ];
      });
      toast.info("Sheet reset to blank boxes");
    }
  }, [scheduleAutoSave]);

  // Calculations
  const calculatedRows = useMemo(() => {
    return entries.map((e, idx) => calculatePrintingRow({ ...e, sequence: idx + 1 }));
  }, [entries]);

  const totals = useMemo(() => {
    return computePrintingTotals(calculatedRows);
  }, [calculatedRows]);

  const reportDataForExport: PrintingDailyReportData = useMemo(() => {
    return {
      date,
      shiftName,
      machineNo,
      operatorName,
      supervisorName,
      status,
      remarks,
      totals,
      entries: calculatedRows,
    };
  }, [date, shiftName, machineNo, operatorName, supervisorName, status, remarks, totals, calculatedRows]);

  return (
    <div className="space-y-5 pb-12">
      {/* Top Header Card */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="h-12 w-12 rounded-xl bg-purple-50 text-purple-700 border border-purple-200 flex items-center justify-center font-bold shadow-xs">
              <Printer className="h-6 w-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl md:text-2xl font-black text-slate-900 tracking-tight">
                  Printing Daily Production Report
                </h1>
                <span
                  className={`text-[10px] font-extrabold uppercase px-2.5 py-0.5 rounded-full border ${
                    status === "APPROVED"
                      ? "bg-emerald-50 text-emerald-700 border-emerald-300"
                      : status === "SUBMITTED"
                      ? "bg-blue-50 text-blue-700 border-blue-300"
                      : "bg-amber-50 text-amber-700 border-amber-300"
                  }`}
                >
                  {status}
                </span>
              </div>
            </div>
          </div>

          {/* Stable Non-Jumping Status + Action Buttons */}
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
                saveError={autoSave.autoSaveError}
                onRetry={() => {
                  void autoSave.flush();
                }}
                savedPrefix="All saved"
              />
            </div>

            <div className="flex items-center justify-end gap-2 whitespace-nowrap shrink-0">
              <button
                onClick={() => exportPrintingReportExcel(reportDataForExport)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 transition-colors shadow-xs"
              >
                <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
                Export Excel
              </button>
              <button
                onClick={() => setIsPrintModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 transition-colors shadow-xs"
              >
                <Printer className="h-4 w-4 text-slate-600" />
                Print Sheet
              </button>
              {!isReadOnly && (
                <button
                  onClick={() => saveReport("SUBMITTED", false)}
                  disabled={isSubmitting || loading}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-xl bg-slate-900 hover:bg-slate-800 text-white transition-colors shadow-xs disabled:opacity-50"
                >
                  <Check className="h-4 w-4 text-emerald-400" />
                  Submit Output
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Metadata Filter Strip (Machine Number removed as requested) */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4 pt-4 border-t border-slate-100">
          <div>
            <label className="flex items-center gap-1 text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">
              <CalendarIcon className="h-3 w-3" /> Date
            </label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold text-slate-800 focus:bg-white focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </div>

          <div>
            <label className="flex items-center gap-1 text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">
              <Clock className="h-3 w-3" /> Shift
            </label>
            <UniversalShiftSelector
              value={shiftName}
              onChange={(val) => setShiftName(val)}
              mode="byName"
              showIcon={false}
              selectClassName="px-3 py-1.5 bg-slate-50 border-slate-200 font-semibold"
            />
          </div>

          <div>
            <label className="flex items-center gap-1 text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">
              <User className="h-3 w-3" /> Operator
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
              placeholder="Select / Type Operator"
            />
          </div>

          <div>
            <label className="flex items-center gap-1 text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">
              <Shield className="h-3 w-3" /> Supervisor
            </label>
            <UniversalPersonnelInput
              type="supervisor"
              disabled={isReadOnly}
              value={supervisorName}
              onChange={(name) => {
                setSupervisorName(name);
                scheduleAutoSave();
              }}
              placeholder="Select / Type Supervisor"
            />
          </div>
        </div>

        {/* Remarks Bar */}
        <div className="mt-3 pt-3 border-t border-slate-100 flex items-center gap-2">
          <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider whitespace-nowrap">
            Shift Remarks:
          </span>
          <input
            type="text"
            disabled={isReadOnly}
            placeholder="Optional production notes, cylinder changes, ink shade variations, batch comments..."
            value={remarks}
            onChange={(e) => {
              setRemarks(e.target.value);
              scheduleAutoSave();
            }}
            className="flex-1 px-3 py-1 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-800 focus:bg-white focus:outline-none focus:ring-1 focus:ring-primary disabled:opacity-60"
          />
        </div>
      </div>

      {/* KPI Cards Strip (Stays outside the fullscreen table) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 p-3 shadow-xs">
          <div className="text-[10px] uppercase font-bold text-slate-500 tracking-wider">Total Rolls</div>
          <div className="text-xl font-black text-slate-900 mt-0.5">{totals.totalRolls}</div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-3 shadow-xs">
          <div className="text-[10px] uppercase font-bold text-slate-500 tracking-wider">Target Prod</div>
          <div className="text-xl font-black text-blue-700 font-mono mt-0.5">
            {totals.totalTargetMtrs.toLocaleString()} <span className="text-xs font-normal text-slate-500">m</span>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-3 shadow-xs">
          <div className="text-[10px] uppercase font-bold text-slate-500 tracking-wider">Fabric Prod</div>
          <div className="text-xl font-black text-sky-700 font-mono mt-0.5">
            {totals.totalProductionMtrs.toLocaleString()} <span className="text-xs font-normal text-slate-500">m</span>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-3 shadow-xs">
          <div className="text-[10px] uppercase font-bold text-slate-500 tracking-wider">Net Weight</div>
          <div className="text-xl font-black text-slate-900 font-mono mt-0.5">
            {totals.totalNetWt.toFixed(1)} <span className="text-xs font-normal text-slate-500">kg</span>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-3 shadow-xs">
          <div className="text-[10px] uppercase font-bold text-slate-500 tracking-wider">Avg GSM</div>
          <div className="text-xl font-black text-blue-600 font-mono mt-0.5">
            {totals.avgWeightGsm.toFixed(1)} <span className="text-xs font-normal text-slate-500">g/m</span>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-3 shadow-xs">
          <div className="text-[10px] uppercase font-bold text-slate-500 tracking-wider">Total Printed</div>
          <div className="text-xl font-black text-emerald-700 font-mono mt-0.5">
            {totals.totalPrintMtrs.toLocaleString()} <span className="text-xs font-normal text-slate-500">m</span>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-3 shadow-xs">
          <div className="text-[10px] uppercase font-bold text-slate-500 tracking-wider">Variance</div>
          <div
            className={`text-xl font-black font-mono mt-0.5 ${
              totals.varianceMtrs < 0 ? "text-rose-600" : "text-emerald-700"
            }`}
          >
            {totals.varianceMtrs > 0 ? `+${totals.varianceMtrs}` : totals.varianceMtrs}{" "}
            <span className="text-xs font-normal text-slate-500">m</span>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-3 shadow-xs">
          <div className="text-[10px] uppercase font-bold text-slate-500 tracking-wider">Efficiency</div>
          <div
            className={`text-xl font-black font-mono mt-0.5 ${
              totals.efficiencyPercent >= 95 ? "text-emerald-600" : "text-amber-600"
            }`}
          >
            {totals.efficiencyPercent.toFixed(1)}%
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* DESKTOP VIEW: 15-Column Spreadsheet (100% Preserved)                      */}
      {/* ========================================================================= */}
      <div className="hidden md:block">
        <div
          ref={tableContainerRef}
          className={`bg-white border border-slate-200 shadow-sm transition-all duration-200 flex flex-col ${
            isFullscreen
              ? "fixed inset-0 z-50 p-4 bg-white overflow-hidden"
              : "rounded-2xl overflow-hidden"
          }`}
        >
          {/* Table Toolbar with Top-Left Fullscreen Expand/Collapse */}
          <div className="p-3 bg-slate-50/90 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-2">
              <button
                onClick={() => setIsFullscreen(!isFullscreen)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold shadow-xs transition-colors"
                title={isFullscreen ? "Collapse to standard view (Esc)" : "Expand sheet to fullscreen"}
              >
                {isFullscreen ? (
                  <>
                    <Minimize2 className="h-4 w-4 text-primary" />
                    <span>Collapse Sheet</span>
                  </>
                ) : (
                  <>
                    <Maximize2 className="h-4 w-4 text-primary" />
                    <span>Expand Sheet</span>
                  </>
                )}
              </button>

              {!isReadOnly && (
                <>
                  <button
                    onClick={handleAddRow}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary hover:bg-primary/90 text-white text-xs font-bold shadow-xs transition-colors"
                  >
                    <Plus className="h-4 w-4" />
                    Add Row
                  </button>

                  {canDelete && (
                    <button
                      onClick={handleResetToBlank}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-600 text-xs font-semibold shadow-xs transition-colors"
                      title="Reset sheet to 5 empty blank rows"
                    >
                      <RotateCcw className="h-3.5 w-3.5 text-slate-500" />
                      Clear / Reset Blank
                    </button>
                  )}
                </>
              )}
            </div>

            <div className="flex items-center gap-3 text-xs text-slate-500">
              <span className="font-semibold text-slate-700">{entries.length} Rows</span>
              <span>•</span>
              <span className="text-[11px] text-slate-400">Avg. GSM = (Net Wt / Prod Mtr) × 1000</span>
            </div>
          </div>

          {/* Scrollable Table */}
          <div className="flex-1 overflow-x-auto overflow-y-auto">
            <fieldset disabled={isReadOnly} className="border-0 p-0 m-0 min-w-0 block">
            <table className="w-full text-left text-xs border-collapse min-w-[1380px]">
              <thead className="sticky top-0 z-20 bg-slate-100 border-b border-slate-300 shadow-xs">
                <tr className="text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                  <th className="py-2.5 px-2 w-12 text-center border-r border-slate-200">#</th>
                  <th className="py-2.5 px-3 w-48 border-r border-slate-200">Company Name</th>
                  <th className="py-2.5 px-3 w-32 border-r border-slate-200">Unit Name</th>
                  <th className="py-2.5 px-3 w-28 border-r border-slate-200">Grade</th>
                  <th className="py-2.5 px-3 w-36 text-right border-r border-slate-200">Target (m)</th>
                  <th className="py-2.5 px-3 w-36 border-r border-slate-200">Drum Size / Cut</th>
                  <th className="py-2.5 px-3 w-36 border-r border-slate-200">Quality</th>
                  <th className="py-2.5 px-3 w-32 border-r border-slate-200">Roll No.</th>
                  <th className="py-2.5 px-3 w-28 border-r border-slate-200">Loom No.</th>
                  <th className="py-2.5 px-3 w-32 text-right border-r border-slate-200">Prod (m)</th>
                  <th className="py-2.5 px-3 w-28 text-right border-r border-slate-200">Net Wt (kg)</th>
                  <th className="py-2.5 px-3 w-28 text-right border-r border-slate-200 bg-blue-50/60 text-blue-900">Avg (g/m)</th>
                  <th className="py-2.5 px-3 w-32 text-right border-r border-slate-200 bg-emerald-50/60 text-emerald-900">Print (m)</th>
                  <th className="py-2.5 px-3 w-44 border-r border-slate-200">Remarks</th>
                  <th className="py-2.5 px-2 w-12 text-center"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {calculatedRows.map((row, idx) => {
                  const rowKey = getPrintingReportRowKey(row, idx);
                  return (
                    <tr
                      key={idx}
                      className={`hover:bg-slate-50/80 transition-colors ${
                        idx % 2 === 1 ? "bg-slate-50/30" : "bg-white"
                      }`}
                    >
                      {/* Sequence */}
                      <td className="py-2 px-2 text-center font-bold text-slate-400 text-xs border-r border-slate-200">
                        {idx + 1}
                      </td>

                      {/* Company Name (Searchable Typing Dropdown with Auto-Save) */}
                      <td className="py-1 px-2 border-r border-slate-200 relative">
                        <input
                          type="text"
                          placeholder="Type or select company..."
                          value={row.companyName || ""}
                          onChange={(e) => {
                            handleFieldChange(idx, "companyName", e.target.value);
                            setActiveCompanySearchRow(idx);
                            fetchPartySuggestions(e.target.value);
                          }}
                          onFocus={() => {
                            setFocusedCell(rowKey, "companyName");
                            setActiveCompanySearchRow(idx);
                            fetchPartySuggestions(row.companyName || "");
                          }}
                          onBlur={() => {
                            clearFocusedCell();
                            setTimeout(() => {
                              setActiveCompanySearchRow(null);
                              handleAutoSavePartyToDataCentre(row);
                            }, 250);
                          }}
                          className="w-full px-2 py-1 border border-slate-300 rounded font-semibold text-slate-900 focus:bg-white focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary text-xs"
                        />

                        {/* Company Suggestions Dropdown */}
                        {activeCompanySearchRow === idx && partySuggestions.length > 0 && (
                          <div className="absolute left-2 top-full mt-1 z-30 w-72 bg-white rounded-lg shadow-xl border border-slate-200 py-1 max-h-56 overflow-y-auto">
                            <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 bg-slate-50 border-b border-slate-100 flex items-center justify-between">
                              <span>Data Centre Parties</span>
                              <Building className="h-3 w-3" />
                            </div>
                            {partySuggestions.map((party) => (
                              <div
                                key={party.id}
                                onMouseDown={() => handleSelectParty(idx, party)}
                                className="px-3 py-1.5 hover:bg-primary/10 cursor-pointer text-xs flex flex-col gap-0.5 border-b border-slate-50 last:border-0"
                              >
                                <div className="flex items-center justify-between gap-1.5">
                                  <span className="font-bold text-slate-800">{party.companyName}</span>
                                  {party.partyMaster?.partyCode && (
                                    <span className="px-1 py-0.5 rounded bg-slate-100 text-slate-600 font-mono text-[9px] font-bold">
                                      {party.partyMaster.partyCode}
                                    </span>
                                  )}
                                </div>
                                <div className="text-[10px] text-slate-500 flex flex-wrap items-center gap-1.5">
                                  {party.unitName && <span>Dest: {party.unitName}</span>}
                                  {party.quality && (
                                    <span className="font-mono text-slate-700 font-semibold">
                                      • {party.qualityMaster?.qualityId ? `${party.qualityMaster.qualityId} ` : ""}
                                      {party.quality}
                                    </span>
                                  )}
                                  {party.grade && <span>• {party.grade}</span>}
                                  {party.drumSize && <span>• Drum: {party.drumSize}</span>}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </td>

                      {/* Unit Name */}
                      <td className="py-1 px-2 border-r border-slate-200">
                        <input
                          type="text"
                          placeholder=""
                          value={row.unitName || ""}
                          onChange={(e) => handleFieldChange(idx, "unitName", e.target.value)}
                          onFocus={() => setFocusedCell(rowKey, "unitName")}
                          onBlur={() => {
                            clearFocusedCell();
                            handleAutoSavePartyToDataCentre(row);
                          }}
                          className="w-full px-2 py-1 border border-slate-300 rounded text-slate-800 focus:bg-white focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary text-xs"
                        />
                      </td>

                      {/* Grade */}
                      <td className="py-1 px-2 border-r border-slate-200">
                        <input
                          type="text"
                          placeholder=""
                          value={row.grade || ""}
                          onChange={(e) => handleFieldChange(idx, "grade", e.target.value)}
                          onFocus={() => setFocusedCell(rowKey, "grade")}
                          onBlur={() => {
                            clearFocusedCell();
                            handleAutoSavePartyToDataCentre(row);
                          }}
                          className="w-full px-2 py-1 border border-slate-300 rounded text-slate-800 focus:bg-white focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary text-xs"
                        />
                      </td>

                      {/* Target Production (in metre) */}
                      <td className="py-1 px-2 border-r border-slate-200">
                        <input
                          type="number"
                          step="any"
                          placeholder="0"
                          value={row.targetProductionMtrs ?? ""}
                          onChange={(e) => handleFieldChange(idx, "targetProductionMtrs", e.target.value)}
                          onFocus={() => setFocusedCell(rowKey, "targetProductionMtrs")}
                          onBlur={() => {
                            clearFocusedCell();
                            handleAutoSavePartyToDataCentre(row);
                          }}
                          className="w-full px-2 py-1 border border-slate-300 rounded font-mono text-right text-blue-700 font-bold focus:bg-white focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary text-xs"
                        />
                      </td>

                      {/* Drum Size / Cut Length */}
                      <td className="py-1 px-2 border-r border-slate-200">
                        <input
                          type="text"
                          placeholder=""
                          value={row.drumSize || ""}
                          onChange={(e) => handleFieldChange(idx, "drumSize", e.target.value)}
                          onFocus={() => setFocusedCell(rowKey, "drumSize")}
                          onBlur={() => {
                            clearFocusedCell();
                            handleAutoSavePartyToDataCentre(row);
                          }}
                          className="w-full px-2 py-1 border border-slate-300 rounded font-mono text-slate-800 focus:bg-white focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary text-xs"
                        />
                      </td>

                      {/* Quality */}
                      <td className="py-1 px-2 border-r border-slate-200 min-w-[200px]">
                        <UniversalQualityInput
                          value={row.quality || ""}
                          onChange={(val) => handleFieldChange(idx, "quality", val)}
                          onFocus={() => setFocusedCell(rowKey, "quality")}
                          onBlur={() => clearFocusedCell()}
                          placeholder="— Quality —"
                          compact={true}
                          inputClassName="h-7 text-xs font-medium"
                        />
                      </td>

                      {/* Roll No. (Autocomplete from Loom Roll Cutting) */}
                      <td className="py-1 px-2 border-r border-slate-200 relative">
                        <input
                          type="text"
                          placeholder=""
                          value={row.rollNumber || ""}
                          onChange={(e) => {
                            handleFieldChange(idx, "rollNumber", e.target.value);
                            setActiveRollSearchRow(idx);
                            fetchAvailableRolls(e.target.value);
                          }}
                          onFocus={() => {
                            setFocusedCell(rowKey, "rollNumber");
                            setActiveRollSearchRow(idx);
                            fetchAvailableRolls(row.rollNumber || "");
                          }}
                          onBlur={() => {
                            clearFocusedCell();
                            setTimeout(() => setActiveRollSearchRow(null), 250);
                          }}
                          className="w-full px-2 py-1 border border-slate-300 rounded font-mono font-bold text-slate-900 focus:bg-white focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary text-xs"
                        />

                        {/* Roll Suggestions Dropdown */}
                        {activeRollSearchRow === idx && availableRolls.length > 0 && (
                          <div className="absolute left-2 top-full mt-1 z-30 w-72 bg-white rounded-lg shadow-xl border border-slate-200 py-1 max-h-56 overflow-y-auto">
                            <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 bg-slate-50 border-b border-slate-100 flex items-center justify-between">
                              <span>Loom Rolls Available</span>
                              <Sparkles className="h-3 w-3 text-amber-500" />
                            </div>
                            {availableRolls.map((roll) => (
                              <div
                                key={roll.id}
                                onMouseDown={() => handleSelectRoll(idx, roll)}
                                className="px-3 py-1.5 hover:bg-primary/10 cursor-pointer text-xs flex flex-col gap-0.5 border-b border-slate-50 last:border-0"
                              >
                                <div className="flex items-center justify-between font-bold text-slate-800">
                                  <span>{roll.rollNumber}</span>
                                  <span className="text-[10px] font-mono text-blue-600">Loom #{roll.loomNumber}</span>
                                </div>
                                <div className="text-[10px] text-slate-500 flex items-center justify-between">
                                  <span className="truncate max-w-[120px]">{roll.qualityType}</span>
                                  <span className="font-mono">{roll.meter}m • {roll.nettWeightKg}kg</span>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </td>

                      {/* Loom No */}
                      <td className="py-1 px-2 border-r border-slate-200">
                        <input
                          type="text"
                          placeholder=""
                          value={row.loomNumber || ""}
                          onChange={(e) => handleFieldChange(idx, "loomNumber", e.target.value)}
                          onFocus={() => setFocusedCell(rowKey, "loomNumber")}
                          onBlur={() => clearFocusedCell()}
                          className="w-full px-2 py-1 border border-slate-300 rounded font-mono text-slate-800 focus:bg-white focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary text-xs"
                        />
                      </td>

                      {/* Production in Metre */}
                      <td className="py-1 px-2 border-r border-slate-200">
                        <input
                          type="number"
                          step="any"
                          placeholder="0"
                          value={row.productionMeter}
                          onChange={(e) => handleFieldChange(idx, "productionMeter", e.target.value)}
                          onFocus={() => setFocusedCell(rowKey, "productionMeter")}
                          onBlur={() => clearFocusedCell()}
                          className="w-full px-2 py-1 border border-slate-300 rounded font-mono font-bold text-right text-slate-900 focus:bg-white focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary text-xs"
                        />
                      </td>

                      {/* Net Wt. (kg) */}
                      <td className="py-1 px-2 border-r border-slate-200">
                        <input
                          type="number"
                          step="any"
                          placeholder="0.0"
                          value={row.netWeight}
                          onChange={(e) => handleFieldChange(idx, "netWeight", e.target.value)}
                          onFocus={() => setFocusedCell(rowKey, "netWeight")}
                          onBlur={() => clearFocusedCell()}
                          className="w-full px-2 py-1 border border-slate-300 rounded font-mono text-right text-slate-900 focus:bg-white focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary text-xs"
                        />
                      </td>

                      {/* Avg (g/m) Auto-Calculated */}
                      <td className="py-2 px-3 border-r border-slate-200 text-right font-mono font-bold text-blue-700 bg-blue-50/40">
                        {Number(row.avgWeight) > 0 ? Number(row.avgWeight).toFixed(1) : "—"}
                      </td>

                      {/* Print in Metre */}
                      <td className="py-1 px-2 border-r border-slate-200 bg-emerald-50/30">
                        <input
                          type="number"
                          step="any"
                          placeholder="0"
                          value={row.printMeter}
                          onChange={(e) => handleFieldChange(idx, "printMeter", e.target.value)}
                          onFocus={() => setFocusedCell(rowKey, "printMeter")}
                          onBlur={() => clearFocusedCell()}
                          className="w-full px-2 py-1 border border-emerald-300 rounded font-mono font-bold text-right text-emerald-800 focus:bg-white focus:outline-none focus:ring-1 focus:ring-emerald-500 focus:border-emerald-500 text-xs"
                        />
                      </td>

                      {/* Remarks */}
                      <td className="py-1 px-2 border-r border-slate-200">
                        <input
                          type="text"
                          placeholder="Notes..."
                          value={row.remarks || ""}
                          onChange={(e) => handleFieldChange(idx, "remarks", e.target.value)}
                          onFocus={() => setFocusedCell(rowKey, "remarks")}
                          onBlur={() => clearFocusedCell()}
                          className="w-full px-2 py-1 border border-slate-300 rounded text-slate-600 focus:bg-white focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary text-xs"
                        />
                      </td>

                      {/* Delete Row Action */}
                      <td className="py-1 px-2 text-center">
                        {!isReadOnly && canDelete && (
                          <button
                            onClick={() => handleRemoveRow(idx)}
                            className="p-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded transition-colors"
                            title="Delete row"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>

              {/* Totals Summary Row */}
              <tfoot className="sticky bottom-0 z-20 bg-slate-100 border-t-2 border-slate-400 shadow-md">
                <tr className="font-bold text-slate-900 text-xs">
                  <td className="py-2.5 px-2 text-center font-black">Σ</td>
                  <td colSpan={3} className="py-2.5 px-3 uppercase tracking-wider text-slate-800 font-extrabold">
                    Total Summary
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-blue-700 font-black">
                    {totals.totalTargetMtrs.toLocaleString()}
                  </td>
                  <td colSpan={4}></td>
                  <td className="py-2.5 px-3 text-right font-mono text-sky-800 font-black">
                    {totals.totalProductionMtrs.toLocaleString()}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-slate-900 font-bold">
                    {totals.totalNetWt.toFixed(1)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-blue-800 font-black bg-blue-100/70">
                    {totals.avgWeightGsm.toFixed(1)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-emerald-800 font-black bg-emerald-100/70">
                    {totals.totalPrintMtrs.toLocaleString()}
                  </td>
                  <td colSpan={2} className="py-2.5 px-3 text-slate-600 text-[11px]">
                    Eff: <strong className="text-emerald-700">{totals.efficiencyPercent.toFixed(1)}%</strong>
                  </td>
                </tr>
              </tfoot>
            </table>
            </fieldset>
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* MOBILE VIEW: Touch-First Collapsible Roll Cards Feed                      */}
      {/* ========================================================================= */}
      <div className="block md:hidden space-y-3">
        {/* Mobile Toolbar */}
        <div className="flex items-center justify-between bg-white p-3 rounded-xl border border-slate-200 shadow-xs">
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-slate-800">
              {calculatedRows.length} Roll Entries
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={expandAllRows}
                className="text-[10px] font-semibold text-sky-600 bg-sky-50 px-2 py-0.5 rounded border border-sky-200"
              >
                Expand
              </button>
              <button
                type="button"
                onClick={collapseAllRows}
                className="text-[10px] font-semibold text-slate-600 bg-slate-50 px-2 py-0.5 rounded border border-slate-200"
              >
                Collapse
              </button>
            </div>
          </div>

          {!isReadOnly && (
            <button
              type="button"
              data-testid="mobile-add-row"
              onClick={handleAddRow}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-primary text-white text-xs font-bold shadow-xs active:scale-95 transition-all"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Entry
            </button>
          )}
        </div>

        {/* Mobile Cards List */}
        <fieldset disabled={isReadOnly} className="space-y-3 border-0 p-0 m-0 min-w-0 block">
        <div className="space-y-3">
          {calculatedRows.map((row, idx) => {
            const rowKey = getPrintingReportRowKey(row, idx);
            const isExpanded = !!expandedRows[idx];
            const hasPrint = Number(row.printMeter) > 0;

            return (
              <div
                key={idx}
                className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden transition-all"
              >
                {/* Header Strip (Accordion Toggle) */}
                <div
                  onClick={() => toggleExpandRow(idx)}
                  className="p-3 bg-slate-50/80 border-b border-slate-100 flex items-center justify-between cursor-pointer select-none active:bg-slate-100"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-6 h-6 rounded-md bg-purple-100 text-purple-800 text-xs font-black flex items-center justify-center shrink-0">
                      {idx + 1}
                    </span>
                    <div className="min-w-0">
                      <h4 className="text-xs font-bold text-slate-900 truncate">
                        {row.companyName || "Party Pending"}
                      </h4>
                      <p className="text-[10px] text-slate-500 truncate">
                        {row.rollNumber ? `Roll #${row.rollNumber}` : "No Roll"} • {row.quality || "Quality Pending"}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`text-xs font-bold px-2 py-0.5 rounded-md font-mono ${
                        hasPrint
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {Number(row.printMeter) || 0} m
                    </span>
                    <button
                      type="button"
                      className="text-slate-400 p-0.5"
                      aria-label="Toggle details"
                    >
                      {isExpanded ? (
                        <ChevronUp className="h-4 w-4" />
                      ) : (
                        <ChevronDown className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>

                {/* Collapsed Summary Metrics Strip */}
                {!isExpanded && (
                  <div className="px-3 py-2 bg-white flex items-center justify-between text-[11px] text-slate-600 border-b border-slate-50">
                    <span>
                      Target: <strong className="text-blue-700">{row.targetProductionMtrs || 0}m</strong>
                    </span>
                    <span>
                      Fabric: <strong className="text-sky-700">{row.productionMeter || 0}m</strong>
                    </span>
                    <span>
                      Avg: <strong className="text-blue-600">{Number(row.avgWeight) > 0 ? Number(row.avgWeight).toFixed(1) : "—"}</strong>
                    </span>
                  </div>
                )}

                {/* Expanded Form Body */}
                {isExpanded && (
                  <div className="p-3.5 space-y-3.5">
                    {/* SECTION 1: Company & Order */}
                    <div className="space-y-2">
                      <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400 block">
                        1. Order & Party Specifications
                      </span>

                      {/* Company Name */}
                      <div className="relative">
                        <label className="text-[10px] font-bold text-slate-600 block mb-0.5">
                          Company Name
                        </label>
                        <input
                          type="text"
                          placeholder="Type or select company..."
                          value={row.companyName || ""}
                          onChange={(e) => {
                            handleFieldChange(idx, "companyName", e.target.value);
                            setActiveCompanySearchRow(idx);
                            fetchPartySuggestions(e.target.value);
                          }}
                          onFocus={() => {
                            setFocusedCell(rowKey, "companyName");
                            setActiveCompanySearchRow(idx);
                            fetchPartySuggestions(row.companyName || "");
                          }}
                          onBlur={() => {
                            clearFocusedCell();
                            setTimeout(() => {
                              setActiveCompanySearchRow(null);
                              handleAutoSavePartyToDataCentre(row);
                            }, 250);
                          }}
                          className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-semibold text-slate-900 focus:bg-white focus:ring-1 focus:ring-primary text-xs"
                        />

                        {/* Dropdown */}
                        {activeCompanySearchRow === idx && partySuggestions.length > 0 && (
                          <div className="absolute left-0 top-full mt-1 z-30 w-full bg-white rounded-lg shadow-xl border border-slate-200 py-1 max-h-52 overflow-y-auto">
                            {partySuggestions.map((party) => (
                              <div
                                key={party.id}
                                onMouseDown={() => handleSelectParty(idx, party)}
                                className="px-3 py-1.5 hover:bg-primary/10 cursor-pointer text-xs border-b border-slate-50 last:border-0"
                              >
                                <span className="font-bold text-slate-800">{party.companyName}</span>
                                <div className="text-[10px] text-slate-500">
                                  {party.unitName && `${party.unitName} • `}
                                  {party.grade && `${party.grade} • `}
                                  {party.drumSize && party.drumSize}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Unit & Grade */}
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="text-[10px] font-bold text-slate-600 block mb-0.5">
                            Unit Name
                          </label>
                          <input
                            type="text"
                            placeholder=""
                            value={row.unitName || ""}
                            onChange={(e) => handleFieldChange(idx, "unitName", e.target.value)}
                            onFocus={() => setFocusedCell(rowKey, "unitName")}
                            onBlur={() => {
                              clearFocusedCell();
                              handleAutoSavePartyToDataCentre(row);
                            }}
                            className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-slate-800 text-xs"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] font-bold text-slate-600 block mb-0.5">
                            Grade
                          </label>
                          <input
                            type="text"
                            placeholder=""
                            value={row.grade || ""}
                            onChange={(e) => handleFieldChange(idx, "grade", e.target.value)}
                            onFocus={() => setFocusedCell(rowKey, "grade")}
                            onBlur={() => {
                              clearFocusedCell();
                              handleAutoSavePartyToDataCentre(row);
                            }}
                            className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-slate-800 text-xs"
                          />
                        </div>
                      </div>

                      {/* Target Prod & Drum Size */}
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="text-[10px] font-bold text-blue-700 block mb-0.5">
                            Target Production (m)
                          </label>
                          <input
                            type="number"
                            step="any"
                            placeholder="0"
                            value={row.targetProductionMtrs ?? ""}
                            onChange={(e) => handleFieldChange(idx, "targetProductionMtrs", e.target.value)}
                            onFocus={() => setFocusedCell(rowKey, "targetProductionMtrs")}
                            onBlur={() => {
                              clearFocusedCell();
                              handleAutoSavePartyToDataCentre(row);
                            }}
                            className="w-full px-2.5 py-1.5 border border-blue-200 bg-blue-50/20 rounded-lg font-mono text-blue-800 font-bold text-xs"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] font-bold text-slate-600 block mb-0.5">
                            Drum Size / Cut
                          </label>
                          <input
                            type="text"
                            placeholder=""
                            value={row.drumSize || ""}
                            onChange={(e) => handleFieldChange(idx, "drumSize", e.target.value)}
                            onFocus={() => setFocusedCell(rowKey, "drumSize")}
                            onBlur={() => {
                              clearFocusedCell();
                              handleAutoSavePartyToDataCentre(row);
                            }}
                            className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono text-slate-800 text-xs"
                          />
                        </div>
                      </div>
                    </div>

                    {/* SECTION 2: Loom Roll & Fabric Input */}
                    <div className="space-y-2 pt-2 border-t border-slate-100">
                      <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400 block">
                        2. Loom Roll & Fabric Selection
                      </span>

                      {/* Roll Number Autocomplete */}
                      <div className="relative">
                        <label className="text-[10px] font-bold text-slate-600 block mb-0.5">
                          Loom Roll Number
                        </label>
                        <input
                          type="text"
                          placeholder=""
                          value={row.rollNumber || ""}
                          onChange={(e) => {
                            handleFieldChange(idx, "rollNumber", e.target.value);
                            setActiveRollSearchRow(idx);
                            fetchAvailableRolls(e.target.value);
                          }}
                          onFocus={() => {
                            setFocusedCell(rowKey, "rollNumber");
                            setActiveRollSearchRow(idx);
                            fetchAvailableRolls(row.rollNumber || "");
                          }}
                          onBlur={() => {
                            clearFocusedCell();
                            setTimeout(() => setActiveRollSearchRow(null), 250);
                          }}
                          className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono font-bold text-slate-900 text-xs"
                        />

                        {/* Dropdown */}
                        {activeRollSearchRow === idx && availableRolls.length > 0 && (
                          <div className="absolute left-0 top-full mt-1 z-30 w-full bg-white rounded-lg shadow-xl border border-slate-200 py-1 max-h-52 overflow-y-auto">
                            {availableRolls.map((roll) => (
                              <div
                                key={roll.id}
                                onMouseDown={() => handleSelectRoll(idx, roll)}
                                className="px-3 py-1.5 hover:bg-primary/10 cursor-pointer text-xs border-b border-slate-50 last:border-0"
                              >
                                <div className="flex items-center justify-between font-bold text-slate-800">
                                  <span>{roll.rollNumber}</span>
                                  <span className="text-[10px] font-mono text-blue-600">Loom #{roll.loomNumber}</span>
                                </div>
                                <div className="text-[10px] text-slate-500 flex items-center justify-between">
                                  <span>{roll.qualityType}</span>
                                  <span className="font-mono">{roll.meter}m • {roll.nettWeightKg}kg</span>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Loom No & Quality */}
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="text-[10px] font-bold text-slate-600 block mb-0.5">
                            Loom Number
                          </label>
                          <input
                            type="text"
                            placeholder=""
                            value={row.loomNumber || ""}
                            onChange={(e) => handleFieldChange(idx, "loomNumber", e.target.value)}
                            onFocus={() => setFocusedCell(rowKey, "loomNumber")}
                            onBlur={() => clearFocusedCell()}
                            className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono text-slate-800 text-xs"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] font-bold text-slate-600 block mb-0.5">
                            Quality
                          </label>
                          <UniversalQualityInput
                            value={row.quality || ""}
                            onChange={(val) => handleFieldChange(idx, "quality", val)}
                            onFocus={() => setFocusedCell(rowKey, "quality")}
                            onBlur={() => clearFocusedCell()}
                            placeholder="Quality"
                            compact={true}
                            inputClassName="h-8 text-xs font-medium"
                          />
                        </div>
                      </div>
                    </div>

                    {/* SECTION 3: Production & Print Readings */}
                    <div className="space-y-2 pt-2 border-t border-slate-100">
                      <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400 block">
                        3. Production & Print Output
                      </span>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="text-[10px] font-bold text-sky-800 block mb-0.5">
                            Fabric Prod (m)
                          </label>
                          <input
                            type="number"
                            step="any"
                            placeholder="0"
                            value={row.productionMeter}
                            onChange={(e) => handleFieldChange(idx, "productionMeter", e.target.value)}
                            onFocus={() => setFocusedCell(rowKey, "productionMeter")}
                            onBlur={() => clearFocusedCell()}
                            className="w-full px-2.5 py-1.5 border border-sky-200 bg-sky-50/20 rounded-lg font-mono font-bold text-sky-900 text-xs"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] font-bold text-slate-700 block mb-0.5">
                            Net Weight (kg)
                          </label>
                          <input
                            type="number"
                            step="any"
                            placeholder="0.0"
                            value={row.netWeight}
                            onChange={(e) => handleFieldChange(idx, "netWeight", e.target.value)}
                            onFocus={() => setFocusedCell(rowKey, "netWeight")}
                            onBlur={() => clearFocusedCell()}
                            className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono font-bold text-slate-900 text-xs"
                          />
                        </div>
                      </div>

                      {/* Print Meters & GSM */}
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="text-[10px] font-bold text-emerald-800 block mb-0.5">
                            Print in Metre (Output)
                          </label>
                          <input
                            type="number"
                            step="any"
                            placeholder="0"
                            value={row.printMeter}
                            onChange={(e) => handleFieldChange(idx, "printMeter", e.target.value)}
                            onFocus={() => setFocusedCell(rowKey, "printMeter")}
                            onBlur={() => clearFocusedCell()}
                            className="w-full px-2.5 py-1.5 border border-emerald-300 bg-emerald-50/40 rounded-lg font-mono font-bold text-emerald-900 text-xs"
                          />
                        </div>
                        <div className="bg-blue-50/60 p-2 rounded-lg border border-blue-100 flex flex-col justify-center">
                          <span className="text-[9px] uppercase font-bold text-blue-700 block">
                            Calculated GSM
                          </span>
                          <span className="text-sm font-extrabold text-blue-900 font-mono">
                            {Number(row.avgWeight) > 0 ? `${Number(row.avgWeight).toFixed(1)} g/m` : "—"}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Remarks & Delete Row */}
                    <div className="pt-2 border-t border-slate-100 flex items-center gap-2">
                      <input
                        type="text"
                        placeholder="Remarks / batch notes..."
                        value={row.remarks || ""}
                        onChange={(e) => handleFieldChange(idx, "remarks", e.target.value)}
                        onFocus={() => setFocusedCell(rowKey, "remarks")}
                        onBlur={() => clearFocusedCell()}
                        className="flex-1 px-2.5 py-1.5 border border-slate-200 rounded-lg text-slate-600 text-xs"
                      />
                      {!isReadOnly && canDelete && (
                        <button
                          type="button"
                          onClick={() => handleRemoveRow(idx)}
                          className="p-1.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50"
                          title="Delete entry"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
        </fieldset>

        {/* Mobile Action Controls */}
        <div className="pt-2 space-y-2">
          {!isReadOnly && (
            <>
              <button
                type="button"
                onClick={handleAddRow}
                className="w-full h-11 rounded-xl border border-dashed border-primary/50 text-primary hover:bg-primary/5 font-bold text-xs flex items-center justify-center gap-2"
              >
                <Plus className="h-4 w-4" />
                + Add Another Roll Entry
              </button>

              <button
                type="button"
                onClick={() => saveReport("SUBMITTED", false)}
                disabled={isSubmitting || loading}
                className="w-full h-11 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-xs"
              >
                <Check className="h-4 w-4 text-emerald-400" />
                Submit Final Printing Report
              </button>
            </>
          )}

          {autoSave.autoSaveError && (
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
              onClick={() => setIsPrintModalOpen(true)}
              className="h-10 rounded-xl border border-slate-200 text-sky-700 font-semibold text-xs flex items-center justify-center gap-1.5"
            >
              <Printer className="h-4 w-4" />
              Print Sheet
            </button>
          </div>
        </div>
      </div>

      {/* Formal Print Preview Modal */}
      <PrintingReportPrintModal
        open={isPrintModalOpen}
        onOpenChange={setIsPrintModalOpen}
        data={reportDataForExport}
      />
    </div>
  );
}
