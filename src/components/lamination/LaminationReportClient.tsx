"use client";

import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import {
  LaminationProductionReportData,
  LaminationProductionEntryData,
  AvailableLaminationRoll,
  DEFAULT_LAMINATION_STARTER_ROWS,
  calculateLaminationEntry,
  computeLaminationReportTotals,
  ensureStarterLaminationRows,
  isLaminationEntryPopulated,
} from "@/lib/lamination/lamination-types";
import {
  reconcileServerLaminationReportEntries,
  serializeLaminationReportPayload,
  getLaminationRowKey,
  FocusedLaminationCell,
} from "@/lib/lamination/production-report-google-docs-sync";
import dynamic from "next/dynamic";
import { UniversalRollSelector } from "./UniversalRollSelector";
import { UniversalQualityInput } from "@/components/ui/UniversalQualityInput";
import { UniversalPersonnelInput } from "@/components/ui/UniversalPersonnelInput";

const LaminationReportPrintModal = dynamic(
  () => import("./LaminationReportPrintModal").then((m) => m.LaminationReportPrintModal),
  { ssr: false }
);
import { exportLaminationReportExcel } from "@/lib/lamination/lamination-report-export";
import { useProductionRealtime } from "@/hooks/useProductionRealtime";
import { useDebouncedAutoSave } from "@/hooks/useDebouncedAutoSave";
import { RealtimeSyncBadge } from "@/components/production/RealtimeSyncBadge";
import { AutoSaveStatusPill } from "@/components/production/AutoSaveStatusPill";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Printer,
  FileSpreadsheet,
  Plus,
  Trash2,
  Layers,
  Calendar,
  User,
  Users,
  CheckCircle2,
  Loader2,
  Clock,
  Film,
  Maximize2,
  Minimize2,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import { toast } from "sonner";
import { UniversalShiftSelector } from "@/components/production/UniversalShiftSelector";
import { useModulePermissions } from "@/components/providers/PermissionsProvider";

export function LaminationReportClient() {
  const { canWrite, canDelete } = useModulePermissions(["LAMINATION", "PRODUCTION"]);
  const todayStr = useMemo(() => {
    const d = new Date();
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  }, []);

  const [date, setDate] = useState<string>(todayStr);
  const [shiftName, setShiftName] = useState<string>("Night Shift");
  const [operatorName, setOperatorName] = useState<string>("");
  const [helperCount, setHelperCount] = useState<number>(3);
  const [supervisorName, setSupervisorName] = useState<string>("");
  const [status, setStatus] = useState<"DRAFT" | "SUBMITTED" | "APPROVED">("DRAFT");
  const isReadOnly = !canWrite || status === "APPROVED";

  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const d = sp.get("date");
    const s = sp.get("shift");
    if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) setDate(d);
    if (s) setShiftName(s);
  }, []);
  const [remarks, setRemarks] = useState<string>("");
  const [breakdownMinutes, setBreakdownMinutes] = useState<string>("");
  const [breakdownReason, setBreakdownReason] = useState<string>("");
  const [reportId, setReportId] = useState<string | undefined>(undefined);

  const [entries, setEntries] = useState<LaminationProductionEntryData[]>(() =>
    ensureStarterLaminationRows([])
  );
  const [loading, setLoading] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);

  // Google Docs Concurrent Sync & Typing Isolation Refs
  const lastSavedPayloadRef = useRef<string>("");
  const hasUnsavedLocalEditsRef = useRef<boolean>(false);
  const activeFocusedCellRef = useRef<FocusedLaminationCell | null>(null);
  const deletedEntryIdsRef = useRef<Set<string>>(new Set());

  const latestDataRef = useRef({
    reportId,
    date,
    shiftName,
    operatorName,
    helperCount,
    supervisorName,
    status,
    remarks,
    breakdownMinutes,
    breakdownReason,
    entries,
  });
  latestDataRef.current = {
    reportId,
    date,
    shiftName,
    operatorName,
    helperCount,
    supervisorName,
    status,
    remarks,
    breakdownMinutes,
    breakdownReason,
    entries,
  };

  const [, setFocusedCellState] = useState<FocusedLaminationCell | null>(null);

  const setFocusedCell = useCallback((rowKey: string, field: keyof LaminationProductionEntryData) => {
    const next = { rowKey, field };
    activeFocusedCellRef.current = next;
    setFocusedCellState(next);
  }, []);

  const clearFocusedCell = useCallback(() => {
    activeFocusedCellRef.current = null;
    setFocusedCellState(null);
  }, []);

  // Available Rolls from Circular Loom Roll Stock
  const [availableRolls, setAvailableRolls] = useState<AvailableLaminationRoll[]>([]);
  const [, setRollsLoading] = useState(false);

  // Modals & Viewport
  const [printModalOpen, setPrintModalOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Mobile accordion state
  const [expandedRolls, setExpandedRolls] = useState<Set<number>>(new Set());

  const toggleExpandRoll = (idx: number) => {
    setExpandedRolls((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const expandAllRolls = () => {
    setExpandedRolls(new Set(entries.map((_, i) => i)));
  };

  const collapseAllRolls = () => {
    setExpandedRolls(new Set());
  };

  // Fetch available rolls from Circular Loom Roll Stock
  const fetchAvailableRolls = useCallback(async () => {
    setRollsLoading(true);
    try {
      const res = await fetch("/api/production/lamination/available-rolls");
      const json = await res.json();
      if (json.success && Array.isArray(json.rolls)) {
        setAvailableRolls(json.rolls);
      }
    } catch (err) {
      console.error("Failed to load available rolls:", err);
    } finally {
      setRollsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAvailableRolls();
  }, [fetchAvailableRolls]);

  // Close fullscreen on Escape
  useEffect(() => {
    if (!isFullscreen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsFullscreen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isFullscreen]);

  // Fetch report for Date and Shift with non-destructive 3-way reconciliation
  const fetchReport = useCallback(async (targetDate: string, targetShift: string, silent: boolean = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await fetch(
        `/api/production/lamination/reports?date=${targetDate}&shiftName=${encodeURIComponent(targetShift)}&_t=${Date.now()}`,
        { cache: "no-store" }
      );
      const json = await res.json();
      if (json.success && json.report) {
        const r = json.report;
        setReportId(r.id);
        if (!hasUnsavedLocalEditsRef.current) {
          setOperatorName(r.operatorName || "");
          setHelperCount(r.helperCount ?? 3);
          setSupervisorName(r.supervisorName || "");
          setStatus(r.status || "DRAFT");
          setRemarks(r.remarks || "");
          setBreakdownMinutes(r.breakdownMinutes ? String(r.breakdownMinutes) : "");
          setBreakdownReason(r.breakdownReason || "");
        }

        const incomingEntries = (r.entries || []).map((e: Partial<LaminationProductionEntryData>, idx: number) =>
          calculateLaminationEntry({ ...e, sequence: idx + 1 })
        );

        setEntries((prev) => {
          const prevPopulated = prev.filter(isLaminationEntryPopulated);
          if (prevPopulated.length === 0 && !hasUnsavedLocalEditsRef.current) {
            lastSavedPayloadRef.current = serializeLaminationReportPayload(r, incomingEntries);
            return ensureStarterLaminationRows(incomingEntries);
          }
          const reconciled = reconcileServerLaminationReportEntries({
            localEntries: prevPopulated,
            incomingEntries,
            focusedCell: activeFocusedCellRef.current,
            hasUnsavedLocalEdits: hasUnsavedLocalEditsRef.current,
            deletedEntryIds: deletedEntryIdsRef.current,
          });
          if (!hasUnsavedLocalEditsRef.current) {
            lastSavedPayloadRef.current = serializeLaminationReportPayload(r, incomingEntries);
          }
          return ensureStarterLaminationRows(reconciled);
        });
      } else if (!hasUnsavedLocalEditsRef.current) {
        // Reset to clean starter rows without creating empty DB rows
        setReportId(undefined);
        setStatus("DRAFT");
        setBreakdownMinutes("");
        setBreakdownReason("");
        setEntries(ensureStarterLaminationRows([]));
        lastSavedPayloadRef.current = "";
      }
    } catch (err) {
      console.error("Failed to load report:", err);
      if (!silent) toast.error("Failed to load report data");
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  const [availableQualities, setAvailableQualities] = useState<string[]>([]);

  // Fetch available distinct qualities across roll cutting, recipes, and past records
  const fetchQualities = useCallback(async () => {
    try {
      const res = await fetch("/api/production/lamination/qualities");
      const json = await res.json();
      if (json.success && Array.isArray(json.qualities)) {
        setAvailableQualities(json.qualities);
      }
    } catch (err) {
      console.error("Failed to load qualities:", err);
    }
  }, []);

  useEffect(() => {
    fetchQualities();
  }, [fetchQualities]);

  useEffect(() => {
    if (date && shiftName) {
      fetchReport(date, shiftName);
    }
  }, [date, shiftName, fetchReport]);

  const realtime = useProductionRealtime({
    module: "lamination",
    sheet: "production-report",
    date,
    shift: shiftName,
    onSync: (event) => {
      // Echo suppression: prevent self-echo circular loops
      if (event?.clientId === realtime.clientId) return;
      if (date && shiftName) {
        fetchReport(date, shiftName, true);
      }
    },
  });

  // Tab switch / sleep wake-up listeners to pull latest edits silently upon return
  useEffect(() => {
    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === "visible" && date && shiftName) {
        fetchReport(date, shiftName, true);
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityOrFocus);
    window.addEventListener("focus", handleVisibilityOrFocus);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
      window.removeEventListener("focus", handleVisibilityOrFocus);
    };
  }, [date, shiftName, fetchReport]);

  const populatedEntries = useMemo(
    () => entries.filter(isLaminationEntryPopulated),
    [entries]
  );

  const realtimeClientIdRef = useRef(realtime.clientId);
  realtimeClientIdRef.current = realtime.clientId;
  const broadcastSyncRef = useRef(realtime.broadcastSync);
  broadcastSyncRef.current = realtime.broadcastSync;
  const markLocalEditRef = useRef(realtime.markLocalEdit);
  markLocalEditRef.current = realtime.markLocalEdit;

  const autoSave = useDebouncedAutoSave({
    delayMs: 1500,
    onSave: async ({ keepalive }) => {
      if (isReadOnly) return "skipped";
      const current = latestDataRef.current;
      const cleanEntries = current.entries.filter(isLaminationEntryPopulated);
      const hasHeaderData = Boolean(
        current.operatorName.trim() ||
          current.supervisorName.trim() ||
          current.remarks.trim() ||
          Number(current.breakdownMinutes) > 0 ||
          current.breakdownReason.trim()
      );
      if (
        !current.date ||
        !current.shiftName ||
        (cleanEntries.length === 0 && deletedEntryIdsRef.current.size === 0 && !hasHeaderData)
      ) {
        return "skipped";
      }

      const payloadString = serializeLaminationReportPayload(
        {
          date: current.date,
          shiftName: current.shiftName,
          operatorName: current.operatorName,
          operatorId: undefined,
          helperCount: Number(current.helperCount) || 0,
          supervisorName: current.supervisorName,
          status: current.status,
          remarks: current.remarks,
          breakdownMinutes: Math.max(0, Math.round(Number(current.breakdownMinutes) || 0)),
          breakdownReason: current.breakdownReason,
        },
        cleanEntries,
        Array.from(deletedEntryIdsRef.current)
      );

      if (payloadString === lastSavedPayloadRef.current) {
        hasUnsavedLocalEditsRef.current = false;
        return "skipped";
      }

      const payload = JSON.parse(payloadString);
      const bodyStr = JSON.stringify({
        ...payload,
        clientId: realtimeClientIdRef.current,
      });

      const res = await fetch("/api/production/lamination/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: bodyStr,
        keepalive: keepalive && bodyStr.length <= 60000,
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json?.error || `Auto-save failed (HTTP ${res.status})`);
      }

      lastSavedPayloadRef.current = payloadString;
      hasUnsavedLocalEditsRef.current = false;
      deletedEntryIdsRef.current.clear();
      if (json.report?.id) setReportId(json.report.id);
      if (Array.isArray(json.report?.entries)) {
        setEntries((prev) =>
          ensureStarterLaminationRows(
            reconcileServerLaminationReportEntries({
              localEntries: prev.filter(isLaminationEntryPopulated),
              incomingEntries: json.report.entries,
              focusedCell: activeFocusedCellRef.current,
              hasUnsavedLocalEdits: hasUnsavedLocalEditsRef.current,
              deletedEntryIds: deletedEntryIdsRef.current,
            })
          )
        );
      }
      broadcastSyncRef.current?.({
        action: current.status === "SUBMITTED" ? "SUBMIT" : "SAVE",
        date: current.date,
        shift: current.shiftName,
      });
      void fetchAvailableRolls();
      return "saved";
    },
  });

  const isAutoSaving = autoSave.isAutoSaving;
  const lastAutoSavedAt = autoSave.lastAutoSavedAt;

  // Trigger debounced auto-save after state commits (never from inside setState updaters)
  const triggerAutoSave = useCallback(() => {
    hasUnsavedLocalEditsRef.current = true;
    markLocalEditRef.current?.();
    autoSave.markDirtyAndSchedule();
  }, [autoSave.markDirtyAndSchedule]);

  // Combined set of master qualities + any dynamically entered in active sheet
  const allQualities = useMemo(() => {
    const set = new Set<string>(availableQualities);
    entries.forEach((e) => {
      if (e.quality && e.quality.trim()) {
        set.add(e.quality.trim());
      }
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [availableQualities, entries]);

  // Derived column totals (ignoring untouched starter rows)
  const totals = useMemo(
    () => computeLaminationReportTotals(populatedEntries),
    [populatedEntries]
  );

  // Handle entry cell changes
  const handleUpdateEntry = (
    index: number,
    field: keyof LaminationProductionEntryData,
    value: LaminationProductionEntryData[keyof LaminationProductionEntryData]
  ) => {
    setEntries((prev) => {
      const next = [...prev];
      const updated = {
        ...next[index],
        [field]: value,
      };
      next[index] = calculateLaminationEntry(updated);
      return next;
    });
    triggerAutoSave();
  };

  // Remove row
  const handleDeleteRow = (index: number) => {
    let shouldTriggerSave = false;
    setEntries((prev) => {
      const target = prev[index];
      if (target?.id) {
        deletedEntryIdsRef.current.add(target.id);
      }
      if (isLaminationEntryPopulated(target)) {
        shouldTriggerSave = true;
      }
      const next = prev.filter((_, i) => i !== index);
      return ensureStarterLaminationRows(
        next,
        next.length === 0 ? DEFAULT_LAMINATION_STARTER_ROWS : 0
      );
    });
    if (shouldTriggerSave) {
      triggerAutoSave();
    }
  };

  // Add blank manual row (fills first blank starter slot or appends)
  const handleAddManualRow = () => {
    hasUnsavedLocalEditsRef.current = true;
    setEntries((prev) => {
      const lastPopulated = [...prev].reverse().find(isLaminationEntryPopulated);
      const newEntry = calculateLaminationEntry({
        sequence: prev.length + 1,
        rollNumber: "",
        quality: lastPopulated?.quality || "",
        size: "500",
        loomNumber: 0,
        rollMeter: 0,
        netWeightBefore: 0,
        avgWeightBefore: 0,
        productionMeter: 0,
        netWeightAfter: 0,
        avgWeightAfter: 0,
        coating: 0,
        remarks: "",
      });
      return [...prev, newEntry];
    });
  };

  // Handle Roll ID selection and auto-populate upstream specs
  const handleRollSelect = (
    index: number,
    rollNumber: string,
    selectedRoll?: AvailableLaminationRoll
  ) => {
    hasUnsavedLocalEditsRef.current = true;
    setEntries((prev) => {
      const next = [...prev];
      if (selectedRoll) {
        next[index] = calculateLaminationEntry({
          ...next[index],
          rollNumber: selectedRoll.rollNumber,
          loomRollCuttingEntryId: selectedRoll.id,
          quality: selectedRoll.qualityType || next[index].quality,
          size: selectedRoll.size || next[index].size || "500",
          loomNumber: selectedRoll.loomNumber || next[index].loomNumber,
          rollMeter: selectedRoll.meter,
          netWeightBefore: selectedRoll.nettWeightKg,
          avgWeightBefore:
            selectedRoll.avgWeightPerMeter ||
            (selectedRoll.meter > 0
              ? Math.round(((selectedRoll.nettWeightKg * 1000) / selectedRoll.meter) * 10) / 10
              : 0),
        });
        toast.success(
          `Bound ${selectedRoll.rollNumber} specs (${selectedRoll.qualityType}, Loom #${selectedRoll.loomNumber})`
        );
      } else {
        next[index] = calculateLaminationEntry({
          ...next[index],
          rollNumber,
        });
      }
      return next;
    });
    triggerAutoSave();
  };

  // Submit report
  const handleSaveReport = async (newStatus: "SUBMITTED" = "SUBMITTED") => {
    if (isReadOnly) return;
    if (!date || !shiftName) {
      toast.error("Please select Date and Shift");
      return;
    }

    if (populatedEntries.length === 0) {
      toast.error("Please enter at least one production entry before saving");
      return;
    }

    autoSave.cancel();
    setSaving(true);
    try {
      const payload: LaminationProductionReportData & { deletedEntryIds: string[]; clientId: string } = {
        id: reportId,
        date,
        shiftName,
        operatorName,
        helperCount: Number(helperCount) || 0,
        supervisorName,
        status: newStatus,
        remarks,
        breakdownMinutes: Math.max(0, Math.round(Number(breakdownMinutes) || 0)),
        breakdownReason: breakdownReason.trim(),
        totalRollMtrs: totals.totalRollMtrs,
        totalNetWtBefore: totals.totalNetWtBefore,
        avgWtBefore: totals.avgWtBefore,
        totalProductionMtrs: totals.totalProductionMtrs,
        totalNetWtAfter: totals.totalNetWtAfter,
        totalWeightDiffKg: totals.totalWeightDiffKg,
        avgWtAfter: totals.avgWtAfter,
        avgCoating: totals.avgCoating,
        entries: populatedEntries,
        deletedEntryIds: Array.from(deletedEntryIdsRef.current),
        clientId: realtime.clientId,
      };

      const res = await fetch("/api/production/lamination/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Failed to save report");
      }

      setReportId(json.report.id);
      setStatus(newStatus);
      hasUnsavedLocalEditsRef.current = false;
      deletedEntryIdsRef.current.clear();
      lastSavedPayloadRef.current = serializeLaminationReportPayload(
        {
          date,
          shiftName,
          operatorName,
          helperCount: Number(helperCount) || 0,
          supervisorName,
          status: newStatus,
          remarks,
          breakdownMinutes: Math.max(0, Math.round(Number(breakdownMinutes) || 0)),
          breakdownReason,
        },
        populatedEntries,
        []
      );
      autoSave.reset(new Date());
      realtime.broadcastSync({
        action: "SUBMIT",
        date,
        shift: shiftName,
      });
      void fetchAvailableRolls();

      toast.success("Lamination Production Report submitted successfully");
    } catch (err) {
      console.error(err);
      toast.error(err instanceof Error ? err.message : "Failed to save report");
    } finally {
      setSaving(false);
    }
  };

  const reportDataForPrint: LaminationProductionReportData = useMemo(
    () => ({
      id: reportId,
      date,
      shiftName,
      operatorName,
      helperCount,
      supervisorName,
      status,
      remarks,
      breakdownMinutes: Math.max(0, Math.round(Number(breakdownMinutes) || 0)),
      breakdownReason: breakdownReason.trim(),
      totalRollMtrs: totals.totalRollMtrs,
      totalNetWtBefore: totals.totalNetWtBefore,
      avgWtBefore: totals.avgWtBefore,
      totalProductionMtrs: totals.totalProductionMtrs,
      totalNetWtAfter: totals.totalNetWtAfter,
      totalWeightDiffKg: totals.totalWeightDiffKg,
      avgWtAfter: totals.avgWtAfter,
      avgCoating: totals.avgCoating,
      entries: populatedEntries,
    }),
    [
      reportId,
      date,
      shiftName,
      operatorName,
      helperCount,
      supervisorName,
      status,
      remarks,
      breakdownMinutes,
      breakdownReason,
      totals,
      populatedEntries,
    ]
  );

  return (
    <div className="space-y-5 font-sans pb-16">
      {/* =========================================================================
          DESKTOP VIEW (100% Preserved - 0 Regression)
          ========================================================================= */}
      <div className="hidden md:block space-y-5">
        {/* Header Banner */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b pb-5">
          <div>
            <div className="flex items-center gap-2.5">
              <div className="p-2.5 rounded-xl bg-sky-500/10 text-sky-600">
                <Film className="w-6 h-6" />
              </div>
              <div>
                <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-3">
                  Lamination Product Report
                  <Badge
                    variant="outline"
                    className={
                      status === "APPROVED"
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                        : status === "SUBMITTED"
                          ? "bg-sky-50 text-sky-700 border-sky-200"
                          : "bg-amber-50 text-amber-700 border-amber-200"
                    }
                  >
                    {status}
                  </Badge>
                </h1>
              </div>
            </div>
          </div>

          {/* Stable Non-Jumping Status + Global Action Buttons */}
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
                lastAutoSavedAt={lastAutoSavedAt}
                saveError={autoSave.autoSaveError}
                onRetry={() => void autoSave.flush()}
              />
            </div>

            <div className="flex items-center justify-end gap-2 whitespace-nowrap shrink-0">
              <Button
                variant="outline"
                size="sm"
                onClick={() => exportLaminationReportExcel(reportDataForPrint)}
                disabled={populatedEntries.length === 0}
                className="h-9 text-xs border-slate-200 hover:bg-slate-50"
              >
                <FileSpreadsheet className="h-4 w-4 mr-1.5 text-emerald-600" />
                Excel Export
              </Button>

              <Button
                variant="outline"
                size="sm"
                onClick={() => setPrintModalOpen(true)}
                disabled={populatedEntries.length === 0}
                className="h-9 text-xs border-slate-200 hover:bg-slate-50"
              >
                <Printer className="h-4 w-4 mr-1.5 text-sky-600" />
                Print Report
              </Button>

              {!isReadOnly && (
                <Button
                  size="sm"
                  onClick={() => handleSaveReport("SUBMITTED")}
                  disabled={saving || populatedEntries.length === 0}
                  className="h-9 text-xs bg-sky-600 hover:bg-sky-700 text-white shadow-xs"
                >
                  {saving ? (
                    <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4 mr-1.5" />
                  )}
                  Submit Report
                </Button>
              )}
            </div>
          </div>
        </div>

        {/* Shift & Header Controls */}
        <div className="bg-white p-4 rounded-xl border border-slate-200/80 shadow-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-3.5 items-end">
            {/* Date */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5 text-slate-400" />
                Report Date
              </label>
              <Input
                type="date"
                value={date}
                onChange={(e) => {
                  void autoSave.flush({ keepalive: true });
                  setDate(e.target.value);
                }}
                className="h-9 text-xs"
              />
            </div>

            {/* Shift */}
            <div>
              <UniversalShiftSelector
                value={shiftName}
                onChange={(val) => {
                  void autoSave.flush({ keepalive: true });
                  setShiftName(val);
                }}
                mode="byName"
                label="Shift"
              />
            </div>

            {/* Operator Name */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1.5">
                <User className="h-3.5 w-3.5 text-slate-400" />
                Operator Name
              </label>
              <UniversalPersonnelInput
                type="operator"
                section="LAMINATION"
                value={operatorName}
                disabled={isReadOnly}
                onChange={(name) => {
                  setOperatorName(name);
                  triggerAutoSave();
                }}
                placeholder="Select operator..."
                inputClassName="h-9"
              />
            </div>

            {/* Helper Count */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1.5">
                <Users className="h-3.5 w-3.5 text-slate-400" />
                No. of Helpers
              </label>
              <Input
                type="number"
                min="0"
                disabled={isReadOnly}
                placeholder=""
                value={helperCount || ""}
                onChange={(e) => {
                  setHelperCount(Number(e.target.value) || 0);
                  triggerAutoSave();
                }}
                className="h-9 text-xs"
              />
            </div>

            {/* Supervisor Name */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1.5">
                <User className="h-3.5 w-3.5 text-slate-400" />
                Floor Supervisor
              </label>
              <UniversalPersonnelInput
                type="supervisor"
                value={supervisorName}
                disabled={isReadOnly}
                onChange={(name) => {
                  setSupervisorName(name);
                  triggerAutoSave();
                }}
                placeholder="Select supervisor..."
                inputClassName="h-9"
              />
            </div>
          </div>
        </div>

        {/* KPI Cards Summary */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5 min-w-0">
          <div className="bg-white p-3 rounded-lg border border-slate-200/80 shadow-2xs">
            <div className="text-[11px] font-medium text-slate-500 uppercase">Rolls</div>
            <div className="text-lg font-bold text-slate-800">{populatedEntries.length}</div>
          </div>

          <div className="bg-white p-3 rounded-lg border border-slate-200/80 shadow-2xs">
            <div className="text-[11px] font-medium text-slate-500 uppercase">Roll Mtr (In)</div>
            <div className="text-lg font-bold text-slate-800">
              {totals.totalRollMtrs.toLocaleString()} m
            </div>
          </div>

          <div className="bg-white p-3 rounded-lg border border-slate-200/80 shadow-2xs">
            <div className="text-[11px] font-medium text-slate-500 uppercase">Net Wt (In)</div>
            <div className="text-lg font-bold text-slate-800">
              {totals.totalNetWtBefore.toFixed(1)} kg
            </div>
          </div>

          <div className="bg-white p-3 rounded-lg border border-slate-200/80 shadow-2xs">
            <div className="text-[11px] font-medium text-slate-500 uppercase">Avg Wt (In)</div>
            <div className="text-lg font-bold text-slate-700">
              {totals.avgWtBefore.toFixed(1)} g/m
            </div>
          </div>

          <div className="bg-white p-3 rounded-lg border border-sky-200 bg-sky-50/30 shadow-2xs">
            <div className="text-[11px] font-medium text-sky-700 uppercase">Production</div>
            <div className="text-lg font-bold text-sky-700">
              {totals.totalProductionMtrs.toLocaleString()} m
            </div>
          </div>

          <div className="bg-white p-3 rounded-lg border border-sky-200 bg-sky-50/30 shadow-2xs">
            <div className="text-[11px] font-medium text-sky-700 uppercase">Net Wt (Out)</div>
            <div className="text-lg font-bold text-sky-700">
              {totals.totalNetWtAfter.toFixed(1)} kg
            </div>
          </div>

          <div className="bg-white p-3 rounded-lg border border-teal-200 bg-teal-50/30 shadow-2xs">
            <div className="text-[11px] font-medium text-teal-700 uppercase">Weight Diff</div>
            <div
              className={`text-lg font-bold ${
                totals.totalWeightDiffKg >= 0 ? "text-teal-700" : "text-amber-700"
              }`}
            >
              {totals.totalWeightDiffKg > 0
                ? `+${totals.totalWeightDiffKg.toFixed(1)}`
                : totals.totalWeightDiffKg.toFixed(1)}{" "}
              kg
            </div>
          </div>

          <div className="bg-white p-3 rounded-lg border border-emerald-200 bg-emerald-50/30 shadow-2xs">
            <div className="text-[11px] font-medium text-emerald-700 uppercase">Avg Coating</div>
            <div className="text-lg font-bold text-emerald-700">
              {totals.avgCoating.toFixed(1)} g/m
            </div>
          </div>
        </div>

        {/* Main Table Area */}
        <div
          className={
            isFullscreen
              ? "fixed inset-0 z-50 bg-background flex flex-col p-4 md:p-6 shadow-2xl overflow-hidden"
              : "bg-white rounded-xl border border-slate-200/80 shadow-xs overflow-hidden"
          }
        >
          {/* Table Toolbar */}
          <div className="p-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/50">
            <div className="flex items-center gap-2">
              {/* Top-Left Fullscreen Expand / Collapse Toggle */}
              <Button
                variant="outline"
                size="sm"
                onClick={() => setIsFullscreen(!isFullscreen)}
                className="h-8.5 text-xs border-slate-300 hover:bg-slate-100 flex items-center gap-1.5 cursor-pointer active:scale-95"
                title={isFullscreen ? "Collapse back to normal view (Esc)" : "Expand table to fullscreen"}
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
              </Button>
              {!isReadOnly && (
                <Button
                  size="sm"
                  onClick={handleAddManualRow}
                  className="h-8.5 text-xs bg-sky-600 hover:bg-sky-700 text-white shadow-xs cursor-pointer flex items-center gap-1.5"
                >
                  <Plus className="h-4 w-4" />
                  <span>Add Blank Row</span>
                </Button>
              )}
            </div>

            <div className="text-xs text-slate-500">
              {populatedEntries.length} populated ({entries.length} table rows) • Selecting a Roll ID auto-populates specs • Output values auto-calculate in real time
            </div>
          </div>

          {/* Data Grid */}
          <div className={isFullscreen ? "overflow-x-auto overflow-y-auto flex-1 border rounded-lg bg-card" : "overflow-x-auto min-h-[380px]"}>
            {loading ? (
              <div className="py-20 flex flex-col items-center justify-center gap-2 text-slate-400">
                <Loader2 className="h-7 w-7 animate-spin text-sky-600" />
                <span className="text-xs">Loading report entries...</span>
              </div>
            ) : (
              <fieldset disabled={isReadOnly} className="border-0 p-0 m-0 min-w-0 block">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b bg-slate-100 text-slate-700 font-semibold">
                    <th className="py-3 px-2.5 text-center w-12">S.No.</th>
                    <th className="py-3 px-3 min-w-[215px]">Roll ID (Stock)</th>
                    <th className="py-3 px-3 min-w-[215px]">Quality</th>
                    <th className="py-3 px-2.5 text-center min-w-[82px]">Width</th>
                    <th className="py-3 px-2.5 text-center min-w-[78px]">Loom #</th>
                    <th className="py-3 px-3 text-right min-w-[116px]">Roll Mtr. (In)</th>
                    <th className="py-3 px-3 text-right min-w-[114px]">Net Wt. (In)</th>
                    <th className="py-3 px-3 text-right min-w-[96px] bg-slate-50">Avg Wt. (In)</th>
                    <th className="py-3 px-3 text-right min-w-[122px] bg-sky-50 text-sky-800">
                      Production (M) *
                    </th>
                    <th className="py-3 px-3 text-right min-w-[118px] bg-sky-50 text-sky-800">
                      Net Wt. (Kg) *
                    </th>
                    <th className="py-3 px-3 text-right min-w-[94px] bg-sky-100/60 text-sky-900 font-bold">
                      Avg (Out)
                    </th>
                    <th className="py-3 px-3 text-right min-w-[112px] bg-teal-50 text-teal-900 font-bold">
                      Weight Diff (Kg)
                    </th>
                    <th className="py-3 px-3 text-right min-w-[100px] bg-emerald-50 text-emerald-900 font-bold">
                      Coating (g/m)
                    </th>
                    <th className="py-3 px-3 min-w-[140px]">Remarks</th>
                    <th className="py-3 px-2 text-center w-12">Del</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {entries.map((entry, index) => {
                    return (
                      <tr
                        key={entry.id || `entry-${index}`}
                        className="hover:bg-slate-50/70 transition-colors"
                      >
                        {/* S.No */}
                        <td className="py-2 px-2 text-center font-medium text-slate-500">
                          {entry.sequence}
                        </td>

                        {/* Column 2: Roll ID Dropdown / Autocomplete */}
                        <td className="py-2.5 px-2.5 min-w-[215px]">
                          <UniversalRollSelector
                            value={entry.rollNumber}
                            availableRolls={availableRolls}
                            alreadySelectedRollNumbers={entries
                              .map((e, i) => (i !== index ? e.rollNumber : ""))
                              .filter(Boolean)}
                            onChange={(rollNo, selectedRoll) =>
                              handleRollSelect(index, rollNo, selectedRoll)
                            }
                          />
                        </td>

                        {/* Column 3: Quality (Auto-populated from Roll ID) */}
                        <td className="py-2.5 px-2.5 min-w-[215px]">
                          <UniversalQualityInput
                            value={entry.quality}
                            onChange={(val) => handleUpdateEntry(index, "quality", val)}
                            options={allQualities}
                            placeholder="— Quality —"
                            compact={true}
                            inputClassName="h-9 text-[13px] font-semibold text-slate-900"
                          />
                        </td>

                        {/* Column 4: Width / Size (Auto-populated) */}
                        <td className="py-2.5 px-2 min-w-[82px]">
                          <Input
                            value={entry.size || ""}
                            onChange={(e) => handleUpdateEntry(index, "size", e.target.value)}
                            onFocus={() => setFocusedCell(getLaminationRowKey(entry, index), "size")}
                            onBlur={clearFocusedCell}
                            className="h-9 px-2 text-[13px] text-center font-mono text-slate-700 bg-transparent border-slate-200 focus:bg-white"
                            placeholder=""
                          />
                        </td>

                        {/* Column 5: Loom Number (Auto-populated) */}
                        <td className="py-2.5 px-2 min-w-[78px]">
                          <Input
                            type="number"
                            value={entry.loomNumber || ""}
                            onChange={(e) =>
                              handleUpdateEntry(index, "loomNumber", Number(e.target.value) || 0)
                            }
                            onFocus={() => setFocusedCell(getLaminationRowKey(entry, index), "loomNumber")}
                            onBlur={clearFocusedCell}
                            className="h-9 px-2 text-[13px] text-center font-mono font-bold text-sky-700 bg-transparent border-slate-200 focus:bg-white"
                            placeholder=""
                          />
                        </td>

                        {/* Column 6: Roll Meter (Before) (Auto-populated) */}
                        <td className="py-2.5 px-2.5 min-w-[116px]">
                          <Input
                            type="number"
                            step="any"
                            value={entry.rollMeter || ""}
                            onChange={(e) =>
                              handleUpdateEntry(index, "rollMeter", Number(e.target.value) || 0)
                            }
                            onFocus={() => setFocusedCell(getLaminationRowKey(entry, index), "rollMeter")}
                            onBlur={clearFocusedCell}
                            className="h-9 px-2.5 text-[13px] text-right font-mono font-medium text-slate-800 bg-transparent border-slate-200 focus:bg-white"
                            placeholder=""
                          />
                        </td>

                        {/* Column 7: Net Wt Before (Auto-populated) */}
                        <td className="py-2.5 px-2.5 min-w-[114px]">
                          <Input
                            type="number"
                            step="any"
                            value={entry.netWeightBefore || ""}
                            onChange={(e) =>
                              handleUpdateEntry(index, "netWeightBefore", Number(e.target.value) || 0)
                            }
                            onFocus={() => setFocusedCell(getLaminationRowKey(entry, index), "netWeightBefore")}
                            onBlur={clearFocusedCell}
                            className="h-9 px-2.5 text-[13px] text-right font-mono font-medium text-slate-800 bg-transparent border-slate-200 focus:bg-white"
                            placeholder=""
                          />
                        </td>

                        {/* Column 8: Avg Wt Before (Auto-calculated) */}
                        <td className="py-2.5 px-3 text-right font-mono text-[13px] font-medium text-slate-600 bg-slate-50/70 min-w-[96px]">
                          {entry.avgWeightBefore > 0 ? entry.avgWeightBefore.toFixed(1) : "—"}
                        </td>

                        {/* Column 9: Production Meter (Laminated Output) */}
                        <td className="py-2.5 px-2.5 bg-sky-50/40 min-w-[122px]">
                          <Input
                            type="number"
                            step="any"
                            value={entry.productionMeter || ""}
                            onChange={(e) =>
                              handleUpdateEntry(index, "productionMeter", Number(e.target.value) || 0)
                            }
                            onFocus={() => setFocusedCell(getLaminationRowKey(entry, index), "productionMeter")}
                            onBlur={clearFocusedCell}
                            className="h-9 px-2.5 text-[13px] text-right font-mono font-bold text-sky-800 bg-white border-sky-300 focus:ring-1 focus:ring-sky-500"
                            placeholder=""
                          />
                        </td>

                        {/* Column 10: Net Wt After (Laminated Output) */}
                        <td className="py-2.5 px-2.5 bg-sky-50/40 min-w-[118px]">
                          <Input
                            type="number"
                            step="any"
                            value={entry.netWeightAfter || ""}
                            onChange={(e) =>
                              handleUpdateEntry(index, "netWeightAfter", Number(e.target.value) || 0)
                            }
                            onFocus={() => setFocusedCell(getLaminationRowKey(entry, index), "netWeightAfter")}
                            onBlur={clearFocusedCell}
                            className="h-9 px-2.5 text-[13px] text-right font-mono font-bold text-sky-800 bg-white border-sky-300 focus:ring-1 focus:ring-sky-500"
                            placeholder=""
                          />
                        </td>

                        {/* Column 11: Avg Wt After (Auto-Calculated in Light Blue) */}
                        <td className="py-2.5 px-3 text-right font-mono text-[13px] font-bold text-sky-700 bg-sky-50/90 border-x border-sky-100 min-w-[94px]">
                          {entry.avgWeightAfter > 0 ? entry.avgWeightAfter.toFixed(1) : "—"}
                        </td>

                        {/* Column 12: Weight Diff (Net Wt Out - Net Wt In) */}
                        <td
                          className={`py-2.5 px-3 text-right font-mono text-[13px] font-bold bg-teal-50/70 border-r border-teal-100 min-w-[112px] ${
                            entry.weightDiffKg >= 0 ? "text-teal-700" : "text-amber-700"
                          }`}
                        >
                          {entry.netWeightAfter > 0 || entry.netWeightBefore > 0
                            ? entry.weightDiffKg > 0
                              ? `+${entry.weightDiffKg.toFixed(1)}`
                              : entry.weightDiffKg.toFixed(1)
                            : "—"}
                        </td>

                        {/* Column 13: Coating g/m (Auto-Calculated in Light Green) */}
                        <td className="py-2.5 px-3 text-right font-mono text-[13px] font-bold text-emerald-700 bg-emerald-50/70 border-r border-emerald-100 min-w-[100px]">
                          {entry.coating !== 0 ? entry.coating.toFixed(1) : "—"}
                        </td>

                        {/* Column 14: Remarks */}
                        <td className="py-2.5 px-3 min-w-[140px]">
                          <Input
                            value={entry.remarks || ""}
                            onChange={(e) => handleUpdateEntry(index, "remarks", e.target.value)}
                            onFocus={() => setFocusedCell(getLaminationRowKey(entry, index), "remarks")}
                            onBlur={clearFocusedCell}
                            className="h-9 px-2.5 text-[13px] bg-transparent border-slate-200 focus:bg-white"
                            placeholder="Notes"
                          />
                        </td>

                        {/* Column 14: Delete */}
                        <td className="py-2 px-2 text-center">
                          {!isReadOnly && canDelete && (
                            <button
                              type="button"
                              onClick={() => handleDeleteRow(index)}
                              className="p-1 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
                              title="Delete row"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}

                  {/* Totals Row */}
                  <tr className="bg-slate-100/90 font-bold border-t-2 border-slate-300 text-slate-900 text-xs">
                    <td colSpan={5} className="py-2.5 px-3 text-right">
                      TOTAL:
                    </td>
                    <td className="py-2.5 px-2.5 text-right">
                      {totals.totalRollMtrs.toLocaleString()}
                    </td>
                    <td className="py-2.5 px-2.5 text-right">
                      {totals.totalNetWtBefore.toFixed(1)}
                    </td>
                    <td className="py-2.5 px-2.5 text-right text-slate-700">
                      {totals.avgWtBefore.toFixed(1)}
                    </td>
                    <td className="py-2.5 px-2.5 text-right text-sky-700 bg-sky-100/50">
                      {totals.totalProductionMtrs.toLocaleString()}
                    </td>
                    <td className="py-2.5 px-2.5 text-right text-sky-700 bg-sky-100/50">
                      {totals.totalNetWtAfter.toFixed(1)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-sky-900 bg-sky-100">
                      {totals.avgWtAfter.toFixed(1)}
                    </td>
                    <td
                      className={`py-3 px-3 text-right font-mono bg-teal-100/80 ${
                        totals.totalWeightDiffKg >= 0 ? "text-teal-900" : "text-amber-800"
                      }`}
                    >
                      {totals.totalWeightDiffKg > 0
                        ? `+${totals.totalWeightDiffKg.toFixed(1)}`
                        : totals.totalWeightDiffKg.toFixed(1)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-emerald-900 bg-emerald-100">
                      {totals.avgCoating.toFixed(1)}
                    </td>
                    <td colSpan={2}></td>
                  </tr>
                </tbody>
              </table>
              </fieldset>
            )}
          </div>

          {/* Breakdown Minutes & Reason Row */}
          <div className="border-t border-slate-200 bg-slate-50/70 p-4">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5 items-center">
              <div className="md:col-span-3">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1 flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5 text-amber-600" />
                  Breakdown (Minutes)
                </label>
                <Input
                  type="number"
                  min="0"
                  step="1"
                  disabled={isReadOnly}
                  value={breakdownMinutes}
                  onChange={(e) => {
                    const clean = e.target.value.replace(/[^0-9]/g, "");
                    setBreakdownMinutes(clean);
                    triggerAutoSave();
                  }}
                  placeholder="0 mins"
                  className="h-9 text-[13px] font-mono font-semibold bg-white border-slate-300"
                />
              </div>
              <div className="md:col-span-9">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                  Breakdown Reason / Remarks
                </label>
                <Input
                  type="text"
                  disabled={isReadOnly}
                  value={breakdownReason}
                  onChange={(e) => {
                    setBreakdownReason(e.target.value);
                    triggerAutoSave();
                  }}
                  placeholder="Enter breakdown reason or remarks (e.g. Die cleaning, power trip, screen change...)"
                  className="h-9 text-[13px] bg-white border-slate-300"
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* =========================================================================
          MOBILE VIEW (Touch-First App Experience)
          ========================================================================= */}
      <div className="block md:hidden space-y-3">
        {/* Mobile Header Card */}
        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="p-2 rounded-xl bg-sky-50 text-sky-700 border border-sky-200/90 shadow-2xs shrink-0">
                <Film className="h-5 w-5 text-sky-600" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <h1 className="text-base font-bold text-slate-900 tracking-tight leading-tight truncate">
                    Lamination Report
                  </h1>
                  <Badge
                    variant="outline"
                    className={`text-[10px] px-1.5 py-0 ${status === "APPROVED"
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                      : status === "SUBMITTED"
                        ? "bg-sky-50 text-sky-700 border-sky-200"
                        : "bg-amber-50 text-amber-700 border-amber-200"
                      }`}
                  >
                    {status}
                  </Badge>
                </div>
                <p className="text-[11px] font-mono text-slate-400 font-medium truncate flex items-center gap-1.5">
                  <span>{date} • {shiftName}</span>
                  {isAutoSaving ? (
                    <span className="text-[10px] text-sky-600 font-semibold animate-pulse flex items-center gap-1">
                      <Loader2 className="h-2.5 w-2.5 animate-spin" /> Saving...
                    </span>
                  ) : lastAutoSavedAt ? (
                    <span className="text-[10px] text-slate-400">
                      • Saved
                    </span>
                  ) : null}
                </p>
              </div>
            </div>

            {/* Quick Actions */}
            <div className="flex items-center gap-1.5 shrink-0">
              <RealtimeSyncBadge
                isConnected={realtime.isConnected}
                lastUpdatedBy={realtime.lastUpdatedBy}
                lastUpdatedAt={realtime.lastUpdatedAt}
                lastAction={realtime.lastAction}
                isSelfUpdate={realtime.isSelfUpdate}
              />
              <Button
                variant="outline"
                size="sm"
                onClick={() => exportLaminationReportExcel(reportDataForPrint)}
                disabled={populatedEntries.length === 0}
                className="p-2 h-8 w-8 text-emerald-700 hover:text-emerald-800 bg-emerald-50 hover:bg-emerald-100 rounded-lg border border-emerald-200 shadow-2xs transition-all cursor-pointer"
                title="Export Excel"
              >
                <FileSpreadsheet className="h-4 w-4" />
              </Button>

              <Button
                variant="outline"
                size="sm"
                onClick={() => setPrintModalOpen(true)}
                disabled={populatedEntries.length === 0}
                className="p-2 h-8 w-8 text-sky-700 hover:text-sky-800 bg-sky-50 hover:bg-sky-100 rounded-lg border border-sky-200 shadow-2xs transition-all cursor-pointer"
                title="Print Report"
              >
                <Printer className="h-4 w-4" />
              </Button>

              {!isReadOnly && (
                <Button
                  size="sm"
                  onClick={() => handleSaveReport("SUBMITTED")}
                  disabled={saving || populatedEntries.length === 0}
                  className="h-8 px-2.5 text-xs font-bold text-white bg-sky-600 hover:bg-sky-700 rounded-lg shadow-2xs transition-all cursor-pointer disabled:opacity-50"
                >
                  {saving ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <span>Submit</span>
                  )}
                </Button>
              )}
            </div>
          </div>
        </div>

        {/* Mobile Shift & Personnel Card */}
        <div className="bg-white border border-slate-200/80 rounded-2xl p-3 shadow-2xs space-y-2.5">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1 flex items-center gap-1">
                <Calendar className="h-2.5 w-2.5 text-slate-400" />
                <span>Date:</span>
              </label>
              <Input
                type="date"
                value={date}
                onChange={(e) => {
                  void autoSave.flush({ keepalive: true });
                  setDate(e.target.value);
                }}
                className="h-8 text-xs font-mono bg-slate-50 border-slate-200"
              />
            </div>
            <div>
              <UniversalShiftSelector
                value={shiftName}
                onChange={(val) => {
                  void autoSave.flush({ keepalive: true });
                  setShiftName(val);
                }}
                mode="byName"
                label="Shift"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1.5 pt-1 border-t border-slate-100">
            <div>
              <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-0.5 truncate">
                Operator
              </label>
              <UniversalPersonnelInput
                type="operator"
                section="LAMINATION"
                value={operatorName}
                disabled={isReadOnly}
                onChange={(name) => {
                  setOperatorName(name);
                  triggerAutoSave();
                }}
                placeholder="Operator"
                inputClassName="h-7 text-[11px]"
              />
            </div>

            <div>
              <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-0.5 truncate">
                Supervisor
              </label>
              <UniversalPersonnelInput
                type="supervisor"
                value={supervisorName}
                disabled={isReadOnly}
                onChange={(name) => {
                  setSupervisorName(name);
                  triggerAutoSave();
                }}
                placeholder="Supervisor"
                inputClassName="h-7 text-[11px]"
              />
            </div>

            <div>
              <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-0.5 truncate">
                Helpers
              </label>
              <Input
                type="number"
                min="0"
                disabled={isReadOnly}
                placeholder=""
                value={helperCount || ""}
                onChange={(e) => {
                  setHelperCount(Number(e.target.value) || 0);
                  triggerAutoSave();
                }}
                className="h-7 text-xs bg-slate-50 border-slate-200 font-mono"
              />
            </div>
          </div>
        </div>

        {/* Mobile 2x2 Bento KPI Cards */}
        <div className="grid grid-cols-2 gap-2">
          {/* Card 1: Production (Out) */}
          <div className="bg-white border border-slate-200/80 rounded-xl p-3 shadow-2xs">
            <div className="flex items-center justify-between text-sky-500 mb-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-sky-700">Production</span>
              <span className="text-[10px] font-bold text-slate-400 font-mono">{populatedEntries.length} Rolls</span>
            </div>
            <div className="flex items-baseline gap-1">
              <span className="text-xl font-black font-mono text-sky-700">
                {totals.totalProductionMtrs.toLocaleString()}
              </span>
              <span className="text-[10px] font-bold text-sky-600">m</span>
            </div>
          </div>

          {/* Card 2: Net Weight (Out) */}
          <div className="bg-white border border-slate-200/80 rounded-xl p-3 shadow-2xs">
            <div className="flex items-center justify-between text-emerald-500 mb-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">Nett Weight</span>
              <span className="text-[10px] font-bold text-slate-400 font-mono">{totals.totalNetWtBefore.toFixed(0)} In</span>
            </div>
            <div className="flex items-baseline gap-1">
              <span className="text-xl font-black font-mono text-emerald-700">
                {totals.totalNetWtAfter.toFixed(1)}
              </span>
              <span className="text-[10px] font-bold text-emerald-600">kg</span>
            </div>
          </div>

          {/* Card 3: Avg Coating */}
          <div className="bg-white border border-slate-200/80 rounded-xl p-3 shadow-2xs">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-800">Avg Coating</span>
              <span className="text-[10px] font-bold text-slate-400">g/m</span>
            </div>
            <div className="flex items-baseline gap-1">
              <span className="text-xl font-black font-mono text-emerald-800">
                {totals.avgCoating.toFixed(1)}
              </span>
              <span className="text-[10px] font-bold text-emerald-700">g/m</span>
            </div>
          </div>

          {/* Card 4: Avg Wt After */}
          <div className="bg-white border border-slate-200/80 rounded-xl p-3 shadow-2xs">
            <div className="flex items-center justify-between text-purple-500 mb-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-purple-700">Avg Wt Out</span>
              <span className="text-[10px] font-bold text-slate-400 font-mono">{totals.avgWtBefore.toFixed(1)} In</span>
            </div>
            <div className="flex items-baseline gap-1">
              <span className="text-xl font-black font-mono text-purple-900">
                {totals.avgWtAfter.toFixed(1)}
              </span>
              <span className="text-[10px] font-bold text-purple-700">g/m</span>
            </div>
          </div>
        </div>

        {/* Entries Header Toolbar */}
        <div className="flex items-center justify-between px-1">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-bold text-slate-800">Roll Entries</span>
            <span className="px-1.5 py-0.5 rounded-full bg-slate-100 text-[10px] font-bold font-mono text-slate-600">
              {entries.length}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {entries.length > 0 && (
              <div className="flex items-center gap-1 text-[11px] font-bold text-sky-600">
                <button type="button" onClick={expandAllRolls} className="hover:underline cursor-pointer">
                  Expand All
                </button>
                <span>•</span>
                <button type="button" onClick={collapseAllRolls} className="hover:underline cursor-pointer">
                  Collapse All
                </button>
              </div>
            )}
            <Button
              size="sm"
              onClick={handleAddManualRow}
              data-testid="mobile-add-row"
              className="h-7 px-2.5 text-[11px] bg-sky-600 hover:bg-sky-700 text-white shadow-2xs rounded-lg cursor-pointer"
            >
              <Plus className="h-3 w-3 mr-1" />
              <span>Add Roll</span>
            </Button>
          </div>
        </div>

        {/* Mobile Roll Entries Cards Feed */}
        <div className="space-y-2.5">
          {loading ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-xs text-slate-500 flex flex-col items-center justify-center gap-2 shadow-2xs">
              <Loader2 className="h-5 w-5 animate-spin text-sky-600" />
              <span>Loading report entries...</span>
            </div>
          ) : populatedEntries.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 text-center space-y-2 shadow-2xs">
              <div className="h-10 w-10 rounded-full bg-slate-100 flex items-center justify-center text-slate-400 mx-auto">
                <Layers className="h-5 w-5" />
              </div>
              <p className="text-xs font-bold text-slate-700">No Production Entries Yet</p>
              <p className="text-[11px] text-slate-400">
                Tap &ldquo;Add Roll&rdquo; above to select a roll from Circular Loom stock.
              </p>
              <Button
                size="sm"
                onClick={handleAddManualRow}
                className="mt-1 h-8 text-xs bg-sky-600 text-white cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5 mr-1" />
                Add Blank Row
              </Button>
            </div>
          ) : (
            entries
              .map((entry, index) => ({ entry, index }))
              .filter(({ entry }) => isLaminationEntryPopulated(entry))
              .map(({ entry, index }) => {
              const isExpanded = expandedRolls.has(index);

              return (
                <div
                  key={entry.id || `mobile-entry-${index}`}
                  className="bg-white border border-slate-200/80 rounded-2xl shadow-2xs overflow-hidden transition-all"
                >
                  {/* Collapsed Card Header */}
                  <div
                    onClick={() => toggleExpandRoll(index)}
                    className="p-3 cursor-pointer flex items-center justify-between gap-2 hover:bg-slate-50/80 transition-colors"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="px-1.5 py-0.5 text-xs font-mono font-bold rounded-md bg-slate-900 text-white shrink-0">
                        #{entry.sequence}
                      </span>
                      <span className="px-1.5 py-0.5 text-xs font-mono font-bold rounded-md bg-slate-100 text-slate-800 border border-slate-200 truncate shrink-0">
                        {entry.rollNumber || "Select Roll"}
                      </span>
                      {entry.loomNumber > 0 && (
                        <span className="px-1.5 py-0.5 text-[10px] font-mono font-bold rounded-md bg-sky-50 text-sky-700 border border-sky-200 shrink-0">
                          Loom #{entry.loomNumber}
                        </span>
                      )}
                      <span className="text-[11px] font-bold text-slate-700 truncate">
                        {entry.quality || "No Quality"}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <div className="text-right">
                        <div className="text-xs font-mono font-black text-sky-700">
                          {entry.productionMeter > 0 ? `${entry.productionMeter} m` : "0 m"}
                        </div>
                        {entry.coating !== 0 && (
                          <div className="text-[9px] font-mono font-bold text-emerald-700">
                            {entry.coating.toFixed(1)} g/m
                          </div>
                        )}
                      </div>
                      {isExpanded ? (
                        <ChevronUp className="h-4 w-4 text-slate-400" />
                      ) : (
                        <ChevronDown className="h-4 w-4 text-slate-400" />
                      )}
                    </div>
                  </div>

                  {/* Expanded Card Body */}
                  {isExpanded && (
                    <div className="p-3 pt-0 border-t border-slate-100 space-y-2.5 bg-slate-50/30">
                      {/* Roll Selector & Quality */}
                      <div className="pt-2 space-y-2">
                        <div>
                          <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                            Roll ID (Circular Loom Stock)
                          </label>
                          <UniversalRollSelector
                            value={entry.rollNumber}
                            availableRolls={availableRolls}
                            alreadySelectedRollNumbers={entries
                              .map((e, i) => (i !== index ? e.rollNumber : ""))
                              .filter(Boolean)}
                            onChange={(rollNo, selectedRoll) =>
                              handleRollSelect(index, rollNo, selectedRoll)
                            }
                          />
                        </div>

                        <div className="grid grid-cols-3 gap-2">
                          <div className="col-span-2">
                            <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                              Quality
                            </label>
                            <UniversalQualityInput
                              value={entry.quality}
                              onChange={(val) => handleUpdateEntry(index, "quality", val)}
                              options={allQualities}
                              placeholder="Quality"
                              compact={true}
                              inputClassName="h-8 text-xs font-semibold"
                            />
                          </div>

                          <div>
                            <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                              Width (mm)
                            </label>
                            <Input
                              type="text"
                              value={entry.size}
                              onChange={(e) => handleUpdateEntry(index, "size", e.target.value)}
                              onFocus={() => setFocusedCell(getLaminationRowKey(entry, index), "size")}
                              onBlur={clearFocusedCell}
                              className="h-8 text-xs font-mono bg-white"
                              placeholder=""
                            />
                          </div>
                        </div>
                      </div>

                      {/* Fabric In Stats (3-col) */}
                      <div>
                        <span className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                          1. Raw Fabric Input (Loom Stock)
                        </span>
                        <div className="grid grid-cols-3 gap-1.5 bg-white p-2 rounded-xl border border-slate-200/80 text-center">
                          <div>
                            <span className="block text-[9px] font-bold uppercase text-slate-400">Roll Mtr</span>
                            <span className="text-xs font-mono font-bold text-slate-800">
                              {entry.rollMeter > 0 ? `${entry.rollMeter} m` : "—"}
                            </span>
                          </div>
                          <div className="border-x border-slate-100">
                            <span className="block text-[9px] font-bold uppercase text-slate-400">Net Wt In</span>
                            <span className="text-xs font-mono font-bold text-slate-800">
                              {entry.netWeightBefore > 0 ? `${entry.netWeightBefore} kg` : "—"}
                            </span>
                          </div>
                          <div>
                            <span className="block text-[9px] font-bold uppercase text-slate-400">Avg Wt In</span>
                            <span className="text-xs font-mono font-bold text-slate-600">
                              {entry.avgWeightBefore > 0 ? `${entry.avgWeightBefore.toFixed(1)} g/m` : "—"}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Laminated Output Inputs (3-col) */}
                      <div>
                        <span className="block text-[10px] font-bold text-sky-800 uppercase tracking-wider mb-1">
                          2. Laminated Output (Floor Measurements) *
                        </span>
                        <div className="grid grid-cols-3 gap-1.5 bg-sky-50/50 p-2 rounded-xl border border-sky-200">
                          <div>
                            <label className="block text-[9px] font-bold uppercase text-sky-800 mb-0.5">Prod (M) *</label>
                            <Input
                              type="number"
                              step="any"
                              value={entry.productionMeter || ""}
                              onChange={(e) =>
                                handleUpdateEntry(index, "productionMeter", Number(e.target.value) || 0)
                              }
                              onFocus={() => setFocusedCell(getLaminationRowKey(entry, index), "productionMeter")}
                              onBlur={clearFocusedCell}
                              className="h-7 text-xs text-right font-bold text-sky-900 bg-white border-sky-300"
                              placeholder="Meters"
                            />
                          </div>
                          <div>
                            <label className="block text-[9px] font-bold uppercase text-sky-800 mb-0.5">Net Wt *</label>
                            <Input
                              type="number"
                              step="any"
                              value={entry.netWeightAfter || ""}
                              onChange={(e) =>
                                handleUpdateEntry(index, "netWeightAfter", Number(e.target.value) || 0)
                              }
                              onFocus={() => setFocusedCell(getLaminationRowKey(entry, index), "netWeightAfter")}
                              onBlur={clearFocusedCell}
                              className="h-7 text-xs text-right font-bold text-sky-900 bg-white border-sky-300"
                              placeholder="Kg"
                            />
                          </div>
                          <div className="text-center pt-0.5">
                            <span className="block text-[9px] font-bold uppercase text-sky-800">Avg Out</span>
                            <span className="text-xs font-mono font-black text-sky-900 block mt-1">
                              {entry.avgWeightAfter > 0 ? `${entry.avgWeightAfter.toFixed(1)}` : "—"}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Weight Diff & Coating Banner */}
                      <div className="grid grid-cols-2 gap-1.5">
                        <div className="flex items-center justify-between p-2 rounded-xl bg-teal-50 border border-teal-200 text-teal-900">
                          <span className="text-[11px] font-bold">Weight Diff:</span>
                          <span className="text-xs font-mono font-black">
                            {entry.netWeightAfter > 0 || entry.netWeightBefore > 0
                              ? entry.weightDiffKg > 0
                                ? `+${entry.weightDiffKg.toFixed(1)} kg`
                                : `${entry.weightDiffKg.toFixed(1)} kg`
                              : "—"}
                          </span>
                        </div>
                        <div className="flex items-center justify-between p-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900">
                          <span className="text-[11px] font-bold">Coating:</span>
                          <span className="text-xs font-mono font-black">
                            {entry.coating !== 0 ? `${entry.coating.toFixed(1)} g/m` : "—"}
                          </span>
                        </div>
                      </div>

                      {/* Remarks & Delete */}
                      <div className="flex items-center gap-2 pt-1 border-t border-slate-100">
                        <Input
                          value={entry.remarks || ""}
                          disabled={isReadOnly}
                          onChange={(e) => handleUpdateEntry(index, "remarks", e.target.value)}
                          onFocus={() => setFocusedCell(getLaminationRowKey(entry, index), "remarks")}
                          onBlur={clearFocusedCell}
                          className="h-7 text-xs bg-white border-slate-200 flex-1"
                          placeholder="Remarks / notes..."
                        />
                        {!isReadOnly && canDelete && (
                          <button
                            type="button"
                            onClick={() => handleDeleteRow(index)}
                            className="p-1.5 text-rose-500 hover:text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-lg border border-rose-200 transition-colors"
                            title="Delete entry"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Mobile Breakdown Minutes & Reason Card */}
        <div className="bg-white border border-slate-200/80 rounded-2xl p-3 shadow-2xs space-y-2">
          <div className="text-[11px] font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5 text-amber-600" />
            <span>Breakdown &amp; Reason</span>
          </div>
          <div className="grid grid-cols-1 gap-2">
            <div>
              <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-0.5">
                Breakdown (Minutes)
              </label>
              <Input
                type="number"
                min="0"
                step="1"
                disabled={isReadOnly}
                value={breakdownMinutes}
                onChange={(e) => {
                  const clean = e.target.value.replace(/[^0-9]/g, "");
                  setBreakdownMinutes(clean);
                  triggerAutoSave();
                }}
                placeholder="0 mins"
                className="h-9 text-xs font-mono font-semibold bg-slate-50 border-slate-200"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-0.5">
                Breakdown Reason / Remarks
              </label>
              <Input
                type="text"
                disabled={isReadOnly}
                value={breakdownReason}
                onChange={(e) => {
                  setBreakdownReason(e.target.value);
                  triggerAutoSave();
                }}
                placeholder="Reason / remarks..."
                className="h-9 text-xs bg-slate-50 border-slate-200"
              />
            </div>
          </div>
        </div>

        {/* Mobile Bottom Action Bar */}
        {!isReadOnly && (
          <div className="space-y-2 pt-2">
            <Button
              type="button"
              onClick={handleAddManualRow}
              variant="outline"
              className="w-full h-10 rounded-xl border border-dashed border-sky-300 bg-sky-50/70 hover:bg-sky-100 text-sky-800 text-xs font-bold transition-all flex items-center justify-center gap-1.5 shadow-2xs"
            >
              <Plus className="h-4 w-4" />
              <span>Add Another Roll Entry</span>
            </Button>

            <Button
              type="button"
              onClick={() => handleSaveReport("SUBMITTED")}
              disabled={saving || populatedEntries.length === 0}
              className="w-full h-10 text-xs font-bold rounded-xl bg-sky-600 hover:bg-sky-700 text-white shadow-xs transition-all flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
              <span>Submit Final Lamination Report</span>
            </Button>
          </div>
        )}
      </div>

      {/* Print Preview Modal */}
      <LaminationReportPrintModal
        open={printModalOpen}
        onOpenChange={setPrintModalOpen}
        data={reportDataForPrint}
      />
    </div>
  );
}
