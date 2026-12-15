"use client";

import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { format } from "date-fns";
import { toast } from "sonner";
import {
  Maximize2,
  Minimize2,
  Plus,
  Trash2,
  Printer,
  FileSpreadsheet,
  RefreshCw,
  RotateCcw,
  CheckCircle2,
  Loader2,
  Scissors,
  Search,
  Calendar,
  Clock,
  User,
  FileCheck,
  AlertCircle,
} from "lucide-react";
import {
  ConvertexReportItem,
  ConvertexDailyReportData,
  calculateConvertexRow,
  computeConvertexTotals,
} from "@/lib/convertex/convertex-types";
import {
  FocusedConvertexReportCell,
  getConvertexReportRowKey,
  reconcileServerConvertexReportEntries,
  serializeConvertexReportPayload,
} from "@/lib/convertex/convertex-daily-report-google-docs-sync";
import dynamic from "next/dynamic";
import { exportConvertexReportExcel } from "@/lib/convertex/convertex-export";
import { UniversalQualityInput } from "@/components/ui/UniversalQualityInput";
import { UniversalPersonnelInput } from "@/components/ui/UniversalPersonnelInput";
import { UniversalShiftSelector } from "@/components/production/UniversalShiftSelector";
import { useProductionRealtime } from "@/hooks/useProductionRealtime";
import { useDebouncedAutoSave } from "@/hooks/useDebouncedAutoSave";
import { RealtimeSyncBadge } from "@/components/production/RealtimeSyncBadge";
import { AutoSaveStatusPill } from "@/components/production/AutoSaveStatusPill";
import { useModulePermissions } from "@/components/providers/PermissionsProvider";

const ConvertexReportPrintModal = dynamic(
  () => import("./ConvertexReportPrintModal").then((m) => m.ConvertexReportPrintModal),
  { ssr: false }
);

function createEmptyConvertexRow(sequence: number): ConvertexReportItem {
  return {
    sequence,
    companyName: "",
    unitName: "",
    grade: "",
    targetProductionPcs: 0,
    quality: "",
    partyName: "",
    rollNumber: "",
    loomNumber: "",
    rollMtr: 0,
    netWeight: 0,
    avgWeight: 0,
    openingMeterReading: 0,
    closingMeterReading: 0,
    coverPatchOs: 0,
    coverPatchDs: 0,
    valvePatch: 0,
    productionPcs: 0,
    productionKg: 0,
    remarks: "",
  };
}

export function ConvertexDailyReportClient() {
  const { canWrite, canDelete } = useModulePermissions(["CONVERTEX", "PRODUCTION"]);
  const [date, setDate] = useState<string>(() => format(new Date(), "yyyy-MM-dd"));
  const [shiftName, setShiftName] = useState<string>("Day Shift");
  const [machineNo, setMachineNo] = useState<string>("Convertex-1");

  const [companyName, setCompanyName] = useState<string>("FLEXICOM INDUSTRIES PVT. LIMITED, KATHUA");
  const [unitName, setUnitName] = useState<string>("Unit-1");
  const [operatorName, setOperatorName] = useState<string>("");
  const [supervisorName, setSupervisorName] = useState<string>("");
  const [status, setStatus] = useState<"DRAFT" | "SUBMITTED" | "APPROVED">("DRAFT");
  const isReadOnly = !canWrite || status === "APPROVED";

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const urlDate = params.get("date");
    const urlShift = params.get("shift");
    const urlMachine = params.get("machine");
    if (urlDate && /^\d{4}-\d{2}-\d{2}$/.test(urlDate)) setDate(urlDate);
    if (urlShift) setShiftName(urlShift);
    if (urlMachine) setMachineNo(urlMachine);
  }, []);
  const [remarks, setRemarks] = useState<string>("");

  // Start with 5 clean rows
  const [entries, setEntries] = useState<ConvertexReportItem[]>(() => [
    createEmptyConvertexRow(1),
    createEmptyConvertexRow(2),
    createEmptyConvertexRow(3),
    createEmptyConvertexRow(4),
    createEmptyConvertexRow(5),
  ]);

  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [isPrintModalOpen, setIsPrintModalOpen] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);

  // Available roll autocomplete picker state
  const [availableRolls, setAvailableRolls] = useState<any[]>([]);
  const [activeRollSearchRow, setActiveRollSearchRow] = useState<number | null>(null);
  const [rollSearchQuery, setRollSearchQuery] = useState<string>("");

  const tableContainerRef = useRef<HTMLDivElement>(null);
  const lastUserEditTimeRef = useRef<number>(0);

  // Google Docs Concurrent Sync & Typing Isolation Refs
  const lastSavedPayloadRef = useRef<string>("");
  const hasUnsavedLocalEditsRef = useRef<boolean>(false);
  const activeFocusedCellRef = useRef<FocusedConvertexReportCell | null>(null);
  const deletedEntryIdsRef = useRef<Set<string>>(new Set());

  const [, setFocusedCellState] = useState<FocusedConvertexReportCell | null>(null);

  const setFocusedCell = useCallback((rowKey: string, field: keyof ConvertexReportItem) => {
    const next = { rowKey, field };
    activeFocusedCellRef.current = next;
    setFocusedCellState(next);
  }, []);

  const clearFocusedCell = useCallback((rowKey: string, field: keyof ConvertexReportItem) => {
    if (
      activeFocusedCellRef.current?.rowKey === rowKey &&
      activeFocusedCellRef.current?.field === field
    ) {
      activeFocusedCellRef.current = null;
      setFocusedCellState(null);
    }
  }, []);

  // Keep a reference to the latest data to prevent stale closures during auto-save
  const latestDataRef = useRef({
    date,
    shiftName,
    machineNo,
    companyName,
    unitName,
    operatorName,
    supervisorName,
    status,
    remarks,
    entries,
  });

  useEffect(() => {
    latestDataRef.current = {
      date,
      shiftName,
      machineNo,
      companyName,
      unitName,
      operatorName,
      supervisorName,
      status,
      remarks,
      entries,
    };
  }, [date, shiftName, machineNo, companyName, unitName, operatorName, supervisorName, status, remarks, entries]);

  // Close fullscreen on Escape
  useEffect(() => {
    if (!isFullscreen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsFullscreen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isFullscreen]);

  // Fetch available rolls for suggestion
  const fetchAvailableRolls = useCallback(async (query: string = "") => {
    try {
      const res = await fetch(
        `/api/production/convertex/available-rolls?search=${encodeURIComponent(query)}`
      );
      if (res.ok) {
        const json = await res.json();
        setAvailableRolls(Array.isArray(json.rolls) ? json.rolls : []);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    fetchAvailableRolls();
  }, [fetchAvailableRolls]);

  // Helper to determine if a row has any user entered data
  const hasRowData = useCallback((e: ConvertexReportItem) => {
    return Boolean(
      (e.companyName && e.companyName.trim()) ||
      (e.unitName && e.unitName.trim()) ||
      (e.rollNumber && e.rollNumber.trim()) ||
      (e.quality && e.quality.trim()) ||
      (e.partyName && e.partyName.trim()) ||
      (e.grade && e.grade.trim()) ||
      (e.loomNumber && e.loomNumber.trim()) ||
      Number(e.productionPcs) > 0 ||
      Number(e.productionKg) > 0 ||
      Number(e.coverPatchOs) > 0 ||
      Number(e.coverPatchDs) > 0 ||
      Number(e.valvePatch) > 0 ||
      Number(e.rollMtr) > 0 ||
      Number(e.netWeight) > 0 ||
      Number(e.openingMeterReading) > 0 ||
      Number(e.closingMeterReading) > 0 ||
      (e.remarks && e.remarks.trim())
    );
  }, []);

  const realtimeClientIdRef = useRef<string | undefined>(undefined);
  const broadcastSyncRef = useRef<((payload: any) => void) | null>(null);
  const markLocalEditRef = useRef<(() => void) | null>(null);

  const autoSave = useDebouncedAutoSave({
    delayMs: 1500,
    onSave: async ({ keepalive }) => {
      if (isReadOnly) return "skipped";
      const current = latestDataRef.current;
      if (!current.date || !current.shiftName) return "skipped";

      const filledEntries = current.entries.filter(hasRowData);
      const hasAnyData =
        filledEntries.length > 0 ||
        Boolean(current.operatorName.trim()) ||
        Boolean(current.supervisorName.trim()) ||
        Boolean(current.remarks.trim());

      if (!hasAnyData && deletedEntryIdsRef.current.size === 0) {
        return "skipped";
      }

      const serializedSnapshot = serializeConvertexReportPayload(current, filledEntries);
      if (serializedSnapshot === lastSavedPayloadRef.current && deletedEntryIdsRef.current.size === 0) {
        hasUnsavedLocalEditsRef.current = false;
        return "skipped";
      }

      const currentTotals = computeConvertexTotals(current.entries);
      const bodyStr = JSON.stringify({
        date: current.date,
        shiftName: current.shiftName,
        machineNo: current.machineNo,
        companyName: current.companyName,
        unitName: current.unitName,
        operatorName: current.operatorName.trim() || undefined,
        supervisorName: current.supervisorName.trim() || undefined,
        status: current.status || "DRAFT",
        remarks: current.remarks.trim() || undefined,
        clientId: realtimeClientIdRef.current,
        deletedEntryIds: Array.from(deletedEntryIdsRef.current),
        totalRolls: currentTotals.totalRolls,
        totalRollMtr: currentTotals.totalRollMtr,
        totalNetWt: currentTotals.totalNetWt,
        avgWeightGsm: currentTotals.avgWeightGsm,
        totalCoverPatchOs: currentTotals.totalCoverPatchOs,
        totalCoverPatchDs: currentTotals.totalCoverPatchDs,
        totalValvePatch: currentTotals.totalValvePatch,
        totalProductionPcs: currentTotals.totalProductionPcs,
        totalProductionKg: currentTotals.totalProductionKg,
        totalTargetPcs: currentTotals.totalTargetPcs,
        entries: filledEntries.map((e, idx) => ({ ...e, sequence: idx + 1 })),
      });

      const res = await fetch("/api/production/convertex/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: bodyStr,
        keepalive: keepalive && bodyStr.length <= 60000,
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json?.error || "Failed to save Convertex report");
      }

      lastSavedPayloadRef.current = serializedSnapshot;
      hasUnsavedLocalEditsRef.current = false;
      deletedEntryIdsRef.current.clear();

      if (Array.isArray(json.report?.entries)) {
        const returnedEntries: ConvertexReportItem[] = json.report.entries.map((e: any, idx: number) =>
          calculateConvertexRow({
            ...e,
            quality: e.quality || e.partyName || "",
            partyName: e.quality || e.partyName || "",
            sequence: idx + 1,
          })
        );
        setEntries((prev) => {
          const reconciled = reconcileServerConvertexReportEntries({
            localEntries: prev,
            incomingEntries: returnedEntries,
            focusedCell: activeFocusedCellRef.current,
            hasUnsavedLocalEdits: hasUnsavedLocalEditsRef.current,
            deletedEntryIds: deletedEntryIdsRef.current,
          });
          while (reconciled.length < 5) {
            reconciled.push(createEmptyConvertexRow(reconciled.length + 1));
          }
          return reconciled;
        });
      }

      broadcastSyncRef.current?.({
        action: current.status === "SUBMITTED" ? "SUBMIT" : "SAVE",
        date: current.date,
        shift: current.shiftName,
      });

      return "saved";
    },
  });

  const autoSaveResetRef = useRef(autoSave.reset);
  autoSaveResetRef.current = autoSave.reset;
  const fetchSeqRef = useRef(0);
  const scopeKeyRef = useRef(`${date}|${shiftName}|${machineNo}`);
  scopeKeyRef.current = `${date}|${shiftName}|${machineNo}`;

  const resetLocalScopeBeforeSwitch = useCallback(() => {
    void autoSave.flush({ keepalive: true });
    autoSaveResetRef.current?.(null);
    hasUnsavedLocalEditsRef.current = false;
    deletedEntryIdsRef.current.clear();
    activeFocusedCellRef.current = null;
    setFocusedCellState(null);
    lastSavedPayloadRef.current = "";
    setStatus("DRAFT");
    setOperatorName("");
    setSupervisorName("");
    setRemarks("");
    setEntries([
      createEmptyConvertexRow(1),
      createEmptyConvertexRow(2),
      createEmptyConvertexRow(3),
      createEmptyConvertexRow(4),
      createEmptyConvertexRow(5),
    ]);
  }, [autoSave]);

  // Fetch report data for Date, Shift, and Machine
  const fetchReportData = useCallback(async (silent: boolean = false) => {
    const reqScope = `${date}|${shiftName}|${machineNo}`;
    const reqId = !silent ? ++fetchSeqRef.current : fetchSeqRef.current;
    if (!silent) {
      setLoading(true);
      autoSaveResetRef.current?.(null);
    }

    try {
      const res = await fetch(
        `/api/production/convertex/reports?date=${date}&shiftName=${encodeURIComponent(
          shiftName
        )}&machineNo=${encodeURIComponent(machineNo)}&_t=${Date.now()}`,
        { cache: "no-store" }
      );
      const json = await res.json();
      if (reqScope !== scopeKeyRef.current || (!silent && reqId !== fetchSeqRef.current)) return;

      if (json.success && json.report) {
        const rep = json.report;
        if (!hasUnsavedLocalEditsRef.current) {
          setStatus(rep.status || "DRAFT");
          setOperatorName(rep.operatorName || "");
          setSupervisorName(rep.supervisorName || "");
          setCompanyName(rep.companyName || "FLEXICOM INDUSTRIES PVT. LIMITED, KATHUA");
          setUnitName(rep.unitName || "Unit-1");
          setRemarks(rep.remarks || "");
        }

        const incomingEntries: ConvertexReportItem[] =
          Array.isArray(rep.entries) && rep.entries.length > 0
            ? rep.entries.map((e: any, idx: number) =>
                calculateConvertexRow({
                  ...e,
                  quality: e.quality || e.partyName || "",
                  partyName: e.quality || e.partyName || "",
                  sequence: idx + 1,
                })
              )
            : [];

        setEntries((prev) => {
          const reconciled = reconcileServerConvertexReportEntries({
            localEntries: prev,
            incomingEntries,
            focusedCell: activeFocusedCellRef.current,
            hasUnsavedLocalEdits: hasUnsavedLocalEditsRef.current,
            deletedEntryIds: deletedEntryIdsRef.current,
          });
          while (reconciled.length < 5) {
            reconciled.push(createEmptyConvertexRow(reconciled.length + 1));
          }
          lastSavedPayloadRef.current = serializeConvertexReportPayload(rep, incomingEntries);
          return reconciled;
        });

        if (!hasUnsavedLocalEditsRef.current && rep.updatedAt) {
          autoSaveResetRef.current?.(new Date(rep.updatedAt));
        }
      } else {
        // No report exists for this shift
        if (!hasUnsavedLocalEditsRef.current) {
          setStatus("DRAFT");
          setRemarks("");
          setEntries([
            createEmptyConvertexRow(1),
            createEmptyConvertexRow(2),
            createEmptyConvertexRow(3),
            createEmptyConvertexRow(4),
            createEmptyConvertexRow(5),
          ]);
          lastSavedPayloadRef.current = "";
          autoSaveResetRef.current?.(null);
        }
      }
    } catch (err: any) {
      if (!silent && reqId === fetchSeqRef.current) {
        toast.error(err.message || "Failed to load Convertex production report");
      }
    } finally {
      if (!silent && reqId === fetchSeqRef.current) setLoading(false);
    }
  }, [date, shiftName, machineNo]);

  useEffect(() => {
    fetchReportData(false);
  }, [fetchReportData]);

  const realtime = useProductionRealtime({
    module: "convertex",
    sheet: "daily-report",
    date,
    shift: shiftName,
    onSync: (event?: { clientId?: string | null }) => {
      // Echo suppression: Ignore notifications originating from this client session
      if (event?.clientId && event.clientId === realtimeClientIdRef.current) return;
      if (Date.now() - lastUserEditTimeRef.current < 2500 && activeFocusedCellRef.current) return;
      fetchReportData(true);
    },
  });

  realtimeClientIdRef.current = realtime.clientId;
  broadcastSyncRef.current = realtime.broadcastSync;
  markLocalEditRef.current = realtime.markLocalEdit;

  // Catch-up upon tab wake-up (e.g., user returns after lock or tab switch)
  useEffect(() => {
    const handleVisibilityCatchup = () => {
      if (document.visibilityState === "visible") {
        fetchReportData(true);
      }
    };
    const handleFocusCatchup = () => {
      fetchReportData(true);
    };

    document.addEventListener("visibilitychange", handleVisibilityCatchup);
    window.addEventListener("focus", handleFocusCatchup);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityCatchup);
      window.removeEventListener("focus", handleFocusCatchup);
    };
  }, [fetchReportData]);

  // Explicit submit handler
  const executeSave = useCallback(
    async (targetStatus: "SUBMITTED" = "SUBMITTED") => {
      if (isReadOnly) return;
      const current = latestDataRef.current;
      if (!current.date || !current.shiftName) return;

      const filledEntries = current.entries.filter(hasRowData);
      if (filledEntries.length === 0) {
        toast.error("Please add at least one entry before submitting for approval");
        return;
      }
      const hasMissingRolls = filledEntries.some((e) => !e.rollNumber?.trim());
      if (hasMissingRolls) {
        toast.error("All production entries must have a valid Roll Number before submission");
        return;
      }

      autoSave.cancel();
      setSaving(true);
      const currentTotals = computeConvertexTotals(current.entries);

      try {
        const payload = {
          date: current.date,
          shiftName: current.shiftName,
          machineNo: current.machineNo,
          companyName: current.companyName,
          unitName: current.unitName,
          operatorName: current.operatorName.trim() || undefined,
          supervisorName: current.supervisorName.trim() || undefined,
          status: targetStatus,
          remarks: current.remarks.trim() || undefined,
          clientId: realtimeClientIdRef.current,
          deletedEntryIds: Array.from(deletedEntryIdsRef.current),
          totalRolls: currentTotals.totalRolls,
          totalRollMtr: currentTotals.totalRollMtr,
          totalNetWt: currentTotals.totalNetWt,
          avgWeightGsm: currentTotals.avgWeightGsm,
          totalCoverPatchOs: currentTotals.totalCoverPatchOs,
          totalCoverPatchDs: currentTotals.totalCoverPatchDs,
          totalValvePatch: currentTotals.totalValvePatch,
          totalProductionPcs: currentTotals.totalProductionPcs,
          totalProductionKg: currentTotals.totalProductionKg,
          totalTargetPcs: currentTotals.totalTargetPcs,
          entries: filledEntries.map((e, idx) => ({ ...e, sequence: idx + 1 })),
        };

        const res = await fetch("/api/production/convertex/reports", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });

        const json = await res.json();
        if (!res.ok || !json.success) {
          throw new Error(json?.error || "Failed to save Convertex report");
        }

        lastSavedPayloadRef.current = serializeConvertexReportPayload(
          { ...current, status: targetStatus },
          filledEntries
        );
        hasUnsavedLocalEditsRef.current = false;
        deletedEntryIdsRef.current.clear();
        setStatus(targetStatus);
        autoSave.reset(new Date());

        if (Array.isArray(json.report?.entries)) {
          const returnedEntries: ConvertexReportItem[] = json.report.entries.map((e: any, idx: number) =>
            calculateConvertexRow({
              ...e,
              quality: e.quality || e.partyName || "",
              partyName: e.quality || e.partyName || "",
              sequence: idx + 1,
            })
          );
          setEntries((prev) => {
            const reconciled = reconcileServerConvertexReportEntries({
              localEntries: prev,
              incomingEntries: returnedEntries,
              focusedCell: activeFocusedCellRef.current,
              hasUnsavedLocalEdits: false,
              deletedEntryIds: deletedEntryIdsRef.current,
            });
            while (reconciled.length < 5) {
              reconciled.push(createEmptyConvertexRow(reconciled.length + 1));
            }
            return reconciled;
          });
        }

        broadcastSyncRef.current?.({
          action: "SUBMIT",
          date: current.date,
          shift: current.shiftName,
        });

        toast.success("Convertex production report submitted successfully!");
      } catch (err: any) {
        console.error("Convertex save error:", err);
        toast.error(err.message || "Failed to save Convertex report");
      } finally {
        setSaving(false);
      }
    },
    [hasRowData, autoSave.cancel, autoSave.reset]
  );

  const markDirtyAndTriggerAutoSave = useCallback(() => {
    hasUnsavedLocalEditsRef.current = true;
    lastUserEditTimeRef.current = Date.now();
    markLocalEditRef.current?.();
    autoSave.markDirtyAndSchedule();
  }, [autoSave.markDirtyAndSchedule]);

  // Handle cell edits with live recalculation and dirty flagging
  const handleCellChange = useCallback(
    (index: number, field: keyof ConvertexReportItem, value: any) => {
      setEntries((prev) => {
        const next = [...prev];
        const updatedRow = { ...next[index], [field]: value };
        next[index] = calculateConvertexRow(updatedRow);
        return next;
      });
      markDirtyAndTriggerAutoSave();
    },
    [markDirtyAndTriggerAutoSave]
  );

  // Add row
  const handleAddRow = useCallback(() => {
    setEntries((prev) => [...prev, createEmptyConvertexRow(prev.length + 1)]);
    markDirtyAndTriggerAutoSave();
  }, [markDirtyAndTriggerAutoSave]);

  // Add 5 rows
  const handleAdd5Rows = useCallback(() => {
    setEntries((prev) => {
      const start = prev.length + 1;
      return [
        ...prev,
        createEmptyConvertexRow(start),
        createEmptyConvertexRow(start + 1),
        createEmptyConvertexRow(start + 2),
        createEmptyConvertexRow(start + 3),
        createEmptyConvertexRow(start + 4),
      ];
    });
    markDirtyAndTriggerAutoSave();
  }, [markDirtyAndTriggerAutoSave]);

  // Reset to blank
  const handleResetToBlank = useCallback(() => {
    if (confirm("Reset sheet to 5 blank rows? Unsaved changes will be discarded.")) {
      setEntries([
        createEmptyConvertexRow(1),
        createEmptyConvertexRow(2),
        createEmptyConvertexRow(3),
        createEmptyConvertexRow(4),
        createEmptyConvertexRow(5),
      ]);
      setRemarks("");
      markDirtyAndTriggerAutoSave();
    }
  }, [markDirtyAndTriggerAutoSave]);

  // Remove row
  const handleRemoveRow = useCallback(
    (index: number) => {
      setEntries((prev) => {
        const target = prev[index];
        if (target?.id) {
          deletedEntryIdsRef.current.add(target.id);
        }
        if (target?.rollNumber?.trim()) {
          deletedEntryIdsRef.current.add(target.rollNumber.trim().toUpperCase());
        }
        if (prev.length <= 1) {
          return [createEmptyConvertexRow(1)];
        }
        return prev
          .filter((_, i) => i !== index)
          .map((row, i) => ({ ...row, sequence: i + 1 }));
      });
      markDirtyAndTriggerAutoSave();
    },
    [markDirtyAndTriggerAutoSave]
  );

  // Select an available roll to populate row
  const handleSelectRoll = useCallback(
    (rowIndex: number, roll: any) => {
      setEntries((prev) => {
        const next = [...prev];
        const target = next[rowIndex];
        next[rowIndex] = calculateConvertexRow({
          ...target,
          rollNumber: roll.rollNumber || target.rollNumber,
          companyName: roll.companyName || target.companyName,
          unitName: roll.unitName || target.unitName,
          grade: roll.grade || target.grade,
          targetProductionPcs: roll.targetProductionPcs || target.targetProductionPcs,
          quality: roll.quality || roll.partyName || target.quality,
          partyName: roll.quality || roll.partyName || target.partyName,
          loomNumber: roll.loomNumber || target.loomNumber,
          rollMtr: roll.rollMtr || target.rollMtr,
          netWeight: roll.netWeight || target.netWeight,
          avgWeight: roll.avgWeight || target.avgWeight,
        });
        return next;
      });
      setActiveRollSearchRow(null);
      markDirtyAndTriggerAutoSave();
    },
    [markDirtyAndTriggerAutoSave]
  );

  // Compute live totals
  const totals = useMemo(() => computeConvertexTotals(entries), [entries]);

  const reportDataForPrint: ConvertexDailyReportData = useMemo(() => {
    return {
      date,
      shiftName,
      machineNo,
      companyName,
      unitName,
      operatorName,
      supervisorName,
      status,
      remarks,
      totalRolls: totals.totalRolls,
      totalRollMtr: totals.totalRollMtr,
      totalNetWt: totals.totalNetWt,
      avgWeightGsm: totals.avgWeightGsm,
      totalCoverPatchOs: totals.totalCoverPatchOs,
      totalCoverPatchDs: totals.totalCoverPatchDs,
      totalValvePatch: totals.totalValvePatch,
      totalProductionPcs: totals.totalProductionPcs,
      totalProductionKg: totals.totalProductionKg,
      totalTargetPcs: totals.totalTargetPcs,
      entries,
    };
  }, [date, shiftName, machineNo, companyName, unitName, operatorName, supervisorName, status, remarks, totals, entries]);

  return (
    <div className="space-y-5 font-sans pb-16">
      {/* Header Control Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-100 pb-5">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-primary">
                Cutting & Bag Making
              </span>
              <span
                className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                  status === "APPROVED"
                    ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                    : status === "SUBMITTED"
                    ? "bg-blue-50 text-blue-700 border border-blue-200"
                    : "bg-amber-50 text-amber-700 border border-amber-200"
                }`}
              >
                {status}
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 mt-1">
              Convertex Daily Production Report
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
                autoSaving={autoSave.isAutoSaving}
                lastAutoSavedAt={autoSave.lastAutoSavedAt}
                saveError={autoSave.autoSaveError}
                onRetry={() => void autoSave.flush()}
                savedPrefix="All saved"
              />
            </div>

            <div className="flex items-center justify-end gap-2 whitespace-nowrap shrink-0">
              <button
                onClick={() => fetchReportData(false)}
                disabled={loading}
                className="p-2 border border-slate-200 rounded-lg hover:bg-slate-50 text-slate-600 transition-colors"
                title="Refresh sheet"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
              </button>

              <button
                type="button"
                onClick={() => exportConvertexReportExcel(reportDataForPrint)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 rounded-lg text-xs font-semibold shadow-xs transition-colors"
              >
                <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                Download Excel
              </button>

              <button
                type="button"
                onClick={() => setIsPrintModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 rounded-lg text-xs font-semibold shadow-xs transition-colors"
              >
                <Printer className="w-4 h-4 text-slate-500" />
                Print Report
              </button>

              {!isReadOnly && (
                <button
                  type="button"
                  onClick={() => executeSave("SUBMITTED")}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-semibold shadow-xs transition-colors"
                >
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileCheck className="w-4 h-4" />}
                  Submit Report
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Filters and Meta Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 pt-4">
          <div>
            <label className="block text-xs font-semibold uppercase text-slate-600 mb-1 flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5 text-slate-400" /> Date
            </label>
            <input
              type="date"
              value={date}
              onChange={(e) => {
                const nextDate = e.target.value;
                if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) return;
                resetLocalScopeBeforeSwitch();
                setDate(nextDate);
              }}
              className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md focus:ring-2 focus:ring-primary/20 focus:border-primary font-medium"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase text-slate-600 mb-1 flex items-center gap-1">
              <Clock className="w-3.5 h-3.5 text-slate-400" /> Shift
            </label>
            <UniversalShiftSelector
              value={shiftName}
              onChange={(val) => {
                resetLocalScopeBeforeSwitch();
                setShiftName(val);
              }}
              mode="byName"
              showIcon={false}
              selectClassName="px-3 py-1.5 border-slate-200"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase text-slate-600 mb-1 flex items-center gap-1">
              <Scissors className="w-3.5 h-3.5 text-slate-400" /> Machine No.
            </label>
            <select
              value={machineNo}
              onChange={(e) => {
                resetLocalScopeBeforeSwitch();
                setMachineNo(e.target.value);
              }}
              className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md focus:ring-2 focus:ring-primary/20 focus:border-primary bg-white font-medium"
            >
              <option value="Convertex-1">Convertex-1</option>
              <option value="Convertex-2">Convertex-2</option>
              <option value="Convertex-3">Convertex-3</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase text-slate-600 mb-1 flex items-center gap-1">
              <User className="w-3.5 h-3.5 text-slate-400" /> Operator Name
            </label>
            <UniversalPersonnelInput
              type="operator"
              section="CONVERTEX"
              value={operatorName}
              disabled={isReadOnly}
              onChange={(name) => {
                setOperatorName(name);
                markDirtyAndTriggerAutoSave();
              }}
              placeholder="Select operator..."
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase text-slate-600 mb-1 flex items-center gap-1">
              <User className="w-3.5 h-3.5 text-slate-400" /> Supervisor Name
            </label>
            <UniversalPersonnelInput
              type="supervisor"
              value={supervisorName}
              disabled={isReadOnly}
              onChange={(name) => {
                setSupervisorName(name);
                markDirtyAndTriggerAutoSave();
              }}
              placeholder="Select supervisor..."
            />
          </div>
        </div>
      </div>

      {/* KPI Cards Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs">
          <div className="text-[11px] font-semibold uppercase text-slate-500 tracking-wider">Total Rolls</div>
          <div className="text-xl font-bold font-mono text-slate-900 mt-1">{totals.totalRolls}</div>
        </div>

        <div className="bg-white border border-sky-200 bg-sky-50/20 rounded-xl p-3.5 shadow-xs">
          <div className="text-[11px] font-semibold uppercase text-sky-700 tracking-wider">Roll Metres</div>
          <div className="text-xl font-bold font-mono text-sky-800 mt-1">{totals.totalRollMtr.toLocaleString()} m</div>
        </div>

        <div className="bg-white border border-purple-200 bg-purple-50/20 rounded-xl p-3.5 shadow-xs">
          <div className="text-[11px] font-semibold uppercase text-purple-700 tracking-wider">Net Weight</div>
          <div className="text-xl font-bold font-mono text-purple-800 mt-1">{totals.totalNetWt.toFixed(1)} kg</div>
        </div>

        <div className="bg-white border border-blue-200 bg-blue-50/20 rounded-xl p-3.5 shadow-xs">
          <div className="text-[11px] font-semibold uppercase text-blue-700 tracking-wider">Avg Weight</div>
          <div className="text-xl font-bold font-mono text-blue-800 mt-1">{totals.avgWeightGsm.toFixed(1)} g/m</div>
        </div>

        <div className="bg-white border border-emerald-200 bg-emerald-50/20 rounded-xl p-3.5 shadow-xs">
          <div className="text-[11px] font-semibold uppercase text-emerald-700 tracking-wider">Production (Pcs)</div>
          <div className="text-xl font-bold font-mono text-emerald-800 mt-1">{totals.totalProductionPcs.toLocaleString()}</div>
        </div>

        <div className="bg-white border border-teal-200 bg-teal-50/20 rounded-xl p-3.5 shadow-xs">
          <div className="text-[11px] font-semibold uppercase text-teal-700 tracking-wider">Production (Kg)</div>
          <div className="text-xl font-bold font-mono text-teal-800 mt-1">{totals.totalProductionKg.toFixed(1)} kg</div>
        </div>

        <div className="bg-white border border-indigo-200 bg-indigo-50/20 rounded-xl p-3.5 shadow-xs">
          <div className="text-[11px] font-semibold uppercase text-indigo-700 tracking-wider">Cover / Valve</div>
          <div className="text-sm font-bold font-mono text-indigo-900 mt-1">
            OS: {totals.totalCoverPatchOs} | DS: {totals.totalCoverPatchDs}
          </div>
          <div className="text-[10px] text-indigo-600/80 mt-0.5">Valve: {totals.totalValvePatch}</div>
        </div>
      </div>

      {/* Spreadsheet Table Container (Desktop: hidden md:flex) */}
      <div
        ref={tableContainerRef}
        className={`hidden md:flex bg-white border border-slate-200 shadow-sm transition-all duration-200 flex-col ${
          isFullscreen
            ? "fixed inset-0 z-50 p-4 bg-white overflow-hidden"
            : "rounded-xl overflow-hidden"
        }`}
      >
        {/* Table Toolbar */}
        <div className="p-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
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

                <button
                  onClick={handleAdd5Rows}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold shadow-xs transition-colors"
                >
                  <Plus className="h-3.5 w-3.5 text-slate-500" />
                  +5 Rows
                </button>

                {canDelete && (
                  <button
                    onClick={handleResetToBlank}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-600 text-xs font-semibold shadow-xs transition-colors"
                    title="Reset sheet to 5 empty blank rows"
                  >
                    <RotateCcw className="h-3.5 w-3.5 text-slate-500" />
                    Reset Blank
                  </button>
                )}
              </>
            )}
          </div>

          <div className="flex items-center gap-3 text-xs text-slate-500">
            <span className="font-semibold text-slate-700">
              {entries.length} {entries.length === 1 ? "row" : "rows"}
            </span>
            <span>•</span>
            <span className="text-emerald-700 font-bold">
              {totals.totalProductionPcs.toLocaleString()} pcs ({totals.totalProductionKg.toFixed(1)} kg)
            </span>
          </div>
        </div>

        {/* Scrollable Spreadsheet Table */}
        <div className="overflow-x-auto flex-1 max-h-[680px]">
          <fieldset disabled={isReadOnly} className="border-0 p-0 m-0 min-w-0 block">
          <table className="w-full text-left text-xs border-collapse min-w-[2000px]">
            <thead className="bg-slate-900 text-white font-semibold text-[11px] sticky top-0 z-10 uppercase tracking-wider">
              {/* Row 1 Header with Grouping */}
              <tr>
                <th rowSpan={2} className="py-2 px-2 text-center w-12 border-r border-slate-800">Sl. No.</th>
                <th rowSpan={2} className="py-2 px-2 text-left w-36 border-r border-slate-800">Company Name</th>
                <th rowSpan={2} className="py-2 px-2 text-left w-24 border-r border-slate-800">Unit Name</th>
                <th rowSpan={2} className="py-2 px-2 text-center w-20 border-r border-slate-800">Grade</th>
                <th rowSpan={2} className="py-2 px-2 text-right w-28 border-r border-slate-800">Target (Pcs)</th>
                <th rowSpan={2} className="py-2 px-2 text-left w-36 border-r border-slate-800 bg-slate-800 text-amber-300">Quality</th>
                <th rowSpan={2} className="py-2 px-2 text-center w-32 border-r border-slate-800">Roll No.</th>
                <th rowSpan={2} className="py-2 px-2 text-center w-20 border-r border-slate-800">Loom No.</th>
                <th rowSpan={2} className="py-2 px-2 text-right w-24 border-r border-slate-800">Roll Mtr</th>
                <th rowSpan={2} className="py-2 px-2 text-right w-24 border-r border-slate-800">Net Wt (Kg)</th>
                <th rowSpan={2} className="py-2 px-2 text-right w-24 border-r border-slate-800">Avg. (g/m)</th>
                <th rowSpan={2} className="py-2 px-2 text-right w-28 border-r border-slate-800">Opening Reading</th>
                <th rowSpan={2} className="py-2 px-2 text-right w-28 border-r border-slate-800">Closing Reading</th>
                {/* Grouped Header: Cover Patch */}
                <th colSpan={2} className="py-1 px-2 text-center border-r border-slate-800 bg-indigo-900/80">Cover Patch</th>
                <th rowSpan={2} className="py-2 px-2 text-right w-24 border-r border-slate-800 bg-indigo-950">Valve Patch</th>
                <th rowSpan={2} className="py-2 px-2 text-right w-32 border-r border-slate-800 bg-emerald-950 text-emerald-300">Prod (In Pcs)</th>
                <th rowSpan={2} className="py-2 px-2 text-right w-32 border-r border-slate-800 bg-teal-950 text-teal-300">Prod (In Kg)</th>
                <th rowSpan={2} className="py-2 px-2 text-left min-w-[140px] border-r border-slate-800">Remarks</th>
                <th rowSpan={2} className="py-2 px-2 text-center w-12">Act</th>
              </tr>
              {/* Row 2 Sub-Headers for Cover Patch */}
              <tr>
                <th className="py-1 px-2 text-right w-20 border-r border-slate-800 bg-indigo-900/90 text-[10px]">OS</th>
                <th className="py-1 px-2 text-right w-20 border-r border-slate-800 bg-indigo-900/90 text-[10px]">DS</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 font-medium">
              {entries.map((entry, index) => {
                const rowKey = getConvertexReportRowKey(entry, index);
                return (
                  <tr
                    key={index}
                    className={`hover:bg-sky-50/40 transition-colors ${
                      index % 2 === 1 ? "bg-slate-50/40" : "bg-white"
                    }`}
                  >
                    {/* Sequence */}
                    <td className="py-1.5 px-2 text-center font-bold text-slate-500 border-r border-slate-200">
                      {entry.sequence}
                    </td>

                    {/* Company Name */}
                    <td className="py-1 px-1 border-r border-slate-200">
                      <input
                        type="text"
                        value={entry.companyName || ""}
                        onChange={(e) => handleCellChange(index, "companyName", e.target.value)}
                        onFocus={() => setFocusedCell(rowKey, "companyName")}
                        onBlur={() => clearFocusedCell(rowKey, "companyName")}
                        placeholder=""
                        className="w-full px-2 py-1 text-xs border border-transparent hover:border-slate-300 focus:border-primary focus:bg-white rounded transition-colors"
                      />
                    </td>

                    {/* Unit Name */}
                    <td className="py-1 px-1 border-r border-slate-200">
                      <input
                        type="text"
                        value={entry.unitName || ""}
                        onChange={(e) => handleCellChange(index, "unitName", e.target.value)}
                        onFocus={() => setFocusedCell(rowKey, "unitName")}
                        onBlur={() => clearFocusedCell(rowKey, "unitName")}
                        placeholder=""
                        className="w-full px-2 py-1 text-xs border border-transparent hover:border-slate-300 focus:border-primary focus:bg-white rounded transition-colors"
                      />
                    </td>

                    {/* Grade */}
                    <td className="py-1 px-1 border-r border-slate-200 text-center">
                      <input
                        type="text"
                        value={entry.grade || ""}
                        onChange={(e) => handleCellChange(index, "grade", e.target.value)}
                        onFocus={() => setFocusedCell(rowKey, "grade")}
                        onBlur={() => clearFocusedCell(rowKey, "grade")}
                        placeholder=""
                        className="w-full px-2 py-1 text-xs text-center border border-transparent hover:border-slate-300 focus:border-primary focus:bg-white rounded transition-colors"
                      />
                    </td>

                    {/* Target Production (in pcs) */}
                    <td className="py-1 px-1 border-r border-slate-200">
                      <input
                        type="number"
                        value={entry.targetProductionPcs || ""}
                        onChange={(e) => handleCellChange(index, "targetProductionPcs", e.target.value)}
                        onFocus={() => setFocusedCell(rowKey, "targetProductionPcs")}
                        onBlur={() => clearFocusedCell(rowKey, "targetProductionPcs")}
                        placeholder="0"
                        className="w-full px-2 py-1 text-xs text-right font-mono text-blue-700 border border-transparent hover:border-slate-300 focus:border-primary focus:bg-white rounded transition-colors"
                      />
                    </td>

                    {/* Quality (Replaced Party Name!) */}
                    <td className="py-1 px-1 border-r border-slate-200 bg-amber-50/20 min-w-[200px]">
                      <UniversalQualityInput
                        value={entry.quality || entry.partyName || ""}
                        onChange={(newVal) => {
                          handleCellChange(index, "quality", newVal);
                          handleCellChange(index, "partyName", newVal);
                        }}
                        onFocus={() => setFocusedCell(rowKey, "quality")}
                        onBlur={() => clearFocusedCell(rowKey, "quality")}
                        placeholder="— Quality —"
                        compact={true}
                        inputClassName="h-7 text-xs font-semibold text-slate-800"
                      />
                    </td>

                    {/* Roll No. (with quick autocomplete popup) */}
                    <td className="py-1 px-1 border-r border-slate-200 relative">
                      <div className="flex items-center gap-1">
                        <input
                          type="text"
                          value={entry.rollNumber}
                          onChange={(e) => {
                            handleCellChange(index, "rollNumber", e.target.value);
                            setRollSearchQuery(e.target.value);
                          }}
                          onFocus={() => {
                            setFocusedCell(rowKey, "rollNumber");
                            setActiveRollSearchRow(index);
                            setRollSearchQuery(entry.rollNumber || "");
                          }}
                          onBlur={() => clearFocusedCell(rowKey, "rollNumber")}
                          placeholder=""
                          className="w-full px-2 py-1 text-xs font-mono font-bold text-slate-900 border border-transparent hover:border-slate-300 focus:border-primary focus:bg-white rounded transition-colors"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            setActiveRollSearchRow(activeRollSearchRow === index ? null : index);
                            setRollSearchQuery(entry.rollNumber || "");
                          }}
                          className="p-1 text-slate-400 hover:text-primary transition-colors"
                          title="Pick from available printed rolls"
                        >
                          <Search className="w-3 h-3" />
                        </button>
                      </div>

                      {/* Autocomplete Dropdown Popup */}
                      {activeRollSearchRow === index && availableRolls.length > 0 && (
                        <div className="absolute left-0 top-full z-30 mt-1 w-80 bg-white border border-slate-300 rounded-lg shadow-xl p-2 max-h-60 overflow-y-auto">
                          <div className="flex items-center justify-between pb-1.5 mb-1.5 border-b border-slate-100 text-[10px] font-bold text-slate-500 uppercase">
                            <span>Available Rolls ({availableRolls.length})</span>
                            <button
                              type="button"
                              onClick={() => setActiveRollSearchRow(null)}
                              className="text-slate-400 hover:text-slate-700"
                            >
                              ✕
                            </button>
                          </div>
                          <div className="space-y-1">
                            {availableRolls
                              .filter(
                                (r) =>
                                  !rollSearchQuery ||
                                  r.rollNumber.toLowerCase().includes(rollSearchQuery.toLowerCase()) ||
                                  (r.companyName && r.companyName.toLowerCase().includes(rollSearchQuery.toLowerCase()))
                              )
                              .slice(0, 15)
                              .map((roll) => (
                                <button
                                  key={roll.id}
                                  type="button"
                                  onClick={() => handleSelectRoll(index, roll)}
                                  className="w-full text-left p-1.5 rounded hover:bg-sky-50 transition-colors flex items-center justify-between text-xs"
                                >
                                  <div>
                                    <span className="font-mono font-bold text-slate-900">
                                      {roll.rollNumber}
                                    </span>
                                    {roll.companyName && (
                                      <span className="text-slate-500 text-[10px] ml-1.5">
                                        ({roll.companyName})
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-right text-[10px] font-mono text-slate-600">
                                    <span>{roll.rollMtr}m</span> / <span>{roll.netWeight}kg</span>
                                  </div>
                                </button>
                              ))}
                          </div>
                        </div>
                      )}
                    </td>

                    {/* Loom No. */}
                    <td className="py-1 px-1 border-r border-slate-200 text-center">
                      <input
                        type="text"
                        value={entry.loomNumber || ""}
                        onChange={(e) => handleCellChange(index, "loomNumber", e.target.value)}
                        onFocus={() => setFocusedCell(rowKey, "loomNumber")}
                        onBlur={() => clearFocusedCell(rowKey, "loomNumber")}
                        placeholder=""
                        className="w-full px-2 py-1 text-xs text-center font-mono text-sky-700 border border-transparent hover:border-slate-300 focus:border-primary focus:bg-white rounded transition-colors"
                      />
                    </td>

                    {/* Roll Mtr */}
                    <td className="py-1 px-1 border-r border-slate-200">
                      <input
                        type="number"
                        step="any"
                        value={entry.rollMtr || ""}
                        onChange={(e) => handleCellChange(index, "rollMtr", e.target.value)}
                        onFocus={() => setFocusedCell(rowKey, "rollMtr")}
                        onBlur={() => clearFocusedCell(rowKey, "rollMtr")}
                        placeholder="0"
                        className="w-full px-2 py-1 text-xs text-right font-mono font-medium text-slate-900 border border-transparent hover:border-slate-300 focus:border-primary focus:bg-white rounded transition-colors"
                      />
                    </td>

                    {/* Net Wt */}
                    <td className="py-1 px-1 border-r border-slate-200">
                      <input
                        type="number"
                        step="any"
                        value={entry.netWeight || ""}
                        onChange={(e) => handleCellChange(index, "netWeight", e.target.value)}
                        onFocus={() => setFocusedCell(rowKey, "netWeight")}
                        onBlur={() => clearFocusedCell(rowKey, "netWeight")}
                        placeholder="0"
                        className="w-full px-2 py-1 text-xs text-right font-mono text-slate-800 border border-transparent hover:border-slate-300 focus:border-primary focus:bg-white rounded transition-colors"
                      />
                    </td>

                    {/* Avg. (g/m) */}
                    <td className="py-1.5 px-2 border-r border-slate-200 text-right font-mono font-bold text-sky-800 bg-sky-50/30">
                      {entry.avgWeight ? entry.avgWeight.toFixed(1) : "—"}
                    </td>

                    {/* Opening Meter Reading */}
                    <td className="py-1 px-1 border-r border-slate-200">
                      <input
                        type="number"
                        step="any"
                        value={entry.openingMeterReading || ""}
                        onChange={(e) => handleCellChange(index, "openingMeterReading", e.target.value)}
                        onFocus={() => setFocusedCell(rowKey, "openingMeterReading")}
                        onBlur={() => clearFocusedCell(rowKey, "openingMeterReading")}
                        placeholder="0"
                        className="w-full px-2 py-1 text-xs text-right font-mono text-slate-600 border border-transparent hover:border-slate-300 focus:border-primary focus:bg-white rounded transition-colors"
                      />
                    </td>

                    {/* Closing Meter Reading */}
                    <td className="py-1 px-1 border-r border-slate-200">
                      <input
                        type="number"
                        step="any"
                        value={entry.closingMeterReading || ""}
                        onChange={(e) => handleCellChange(index, "closingMeterReading", e.target.value)}
                        onFocus={() => setFocusedCell(rowKey, "closingMeterReading")}
                        onBlur={() => clearFocusedCell(rowKey, "closingMeterReading")}
                        placeholder="0"
                        className="w-full px-2 py-1 text-xs text-right font-mono text-slate-600 border border-transparent hover:border-slate-300 focus:border-primary focus:bg-white rounded transition-colors"
                      />
                    </td>

                    {/* Cover Patch OS */}
                    <td className="py-1 px-1 border-r border-slate-200 bg-indigo-50/15">
                      <input
                        type="number"
                        step="any"
                        value={entry.coverPatchOs || ""}
                        onChange={(e) => handleCellChange(index, "coverPatchOs", e.target.value)}
                        onFocus={() => setFocusedCell(rowKey, "coverPatchOs")}
                        onBlur={() => clearFocusedCell(rowKey, "coverPatchOs")}
                        placeholder="0"
                        className="w-full px-2 py-1 text-xs text-right font-mono text-indigo-700 border border-transparent hover:border-indigo-300 focus:border-indigo-500 rounded transition-colors"
                      />
                    </td>

                    {/* Cover Patch DS */}
                    <td className="py-1 px-1 border-r border-slate-200 bg-indigo-50/15">
                      <input
                        type="number"
                        step="any"
                        value={entry.coverPatchDs || ""}
                        onChange={(e) => handleCellChange(index, "coverPatchDs", e.target.value)}
                        onFocus={() => setFocusedCell(rowKey, "coverPatchDs")}
                        onBlur={() => clearFocusedCell(rowKey, "coverPatchDs")}
                        placeholder="0"
                        className="w-full px-2 py-1 text-xs text-right font-mono text-indigo-700 border border-transparent hover:border-indigo-300 focus:border-indigo-500 rounded transition-colors"
                      />
                    </td>

                    {/* Valve Patch */}
                    <td className="py-1 px-1 border-r border-slate-200 bg-indigo-50/20">
                      <input
                        type="number"
                        step="any"
                        value={entry.valvePatch || ""}
                        onChange={(e) => handleCellChange(index, "valvePatch", e.target.value)}
                        onFocus={() => setFocusedCell(rowKey, "valvePatch")}
                        onBlur={() => clearFocusedCell(rowKey, "valvePatch")}
                        placeholder="0"
                        className="w-full px-2 py-1 text-xs text-right font-mono text-indigo-800 border border-transparent hover:border-indigo-300 focus:border-indigo-500 rounded transition-colors"
                      />
                    </td>

                    {/* Production (In Pcs) */}
                    <td className="py-1 px-1 border-r border-slate-200 bg-emerald-50/25">
                      <input
                        type="number"
                        value={entry.productionPcs || ""}
                        onChange={(e) => handleCellChange(index, "productionPcs", e.target.value)}
                        onFocus={() => setFocusedCell(rowKey, "productionPcs")}
                        onBlur={() => clearFocusedCell(rowKey, "productionPcs")}
                        placeholder="0"
                        className="w-full px-2 py-1 text-xs text-right font-mono font-bold text-emerald-700 bg-transparent border border-transparent hover:border-emerald-300 focus:border-emerald-500 rounded transition-colors"
                      />
                    </td>

                    {/* Production (In Kg) */}
                    <td className="py-1 px-1 border-r border-slate-200 bg-teal-50/25">
                      <input
                        type="number"
                        step="any"
                        value={entry.productionKg || ""}
                        onChange={(e) => handleCellChange(index, "productionKg", e.target.value)}
                        onFocus={() => setFocusedCell(rowKey, "productionKg")}
                        onBlur={() => clearFocusedCell(rowKey, "productionKg")}
                        placeholder="0.00"
                        className="w-full px-2 py-1 text-xs text-right font-mono font-bold text-teal-800 bg-transparent border border-transparent hover:border-teal-300 focus:border-teal-500 rounded transition-colors"
                      />
                    </td>

                    {/* Remarks */}
                    <td className="py-1 px-1 border-r border-slate-200">
                      <input
                        type="text"
                        value={entry.remarks || ""}
                        onChange={(e) => handleCellChange(index, "remarks", e.target.value)}
                        onFocus={() => setFocusedCell(rowKey, "remarks")}
                        onBlur={() => clearFocusedCell(rowKey, "remarks")}
                        placeholder="Notes..."
                        className="w-full px-2 py-1 text-xs text-slate-700 border border-transparent hover:border-slate-300 focus:border-primary focus:bg-white rounded transition-colors"
                      />
                    </td>

                    {/* Delete Action */}
                    <td className="py-1 px-1 text-center">
                      {!isReadOnly && canDelete && (
                        <button
                          type="button"
                          onClick={() => handleRemoveRow(index)}
                          className="p-1.5 text-slate-400 hover:text-red-600 rounded hover:bg-red-50 transition-colors"
                          title="Delete row"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>

            {/* Totals Summary Footer Row */}
            <tfoot className="bg-slate-100 font-bold border-t-2 border-slate-900 text-slate-900 sticky bottom-0 z-10 text-xs">
              <tr>
                <td colSpan={4} className="py-2.5 px-3 text-right uppercase text-[11px] tracking-wider">
                  SHIFT TOTALS:
                </td>
                <td className="py-2.5 px-2 text-right font-mono text-blue-700">
                  {totals.totalTargetPcs > 0 ? totals.totalTargetPcs.toLocaleString() : "—"}
                </td>
                <td colSpan={3} className="py-2.5 px-2 text-center text-slate-600">
                  {totals.totalRolls} ROLLS
                </td>
                <td className="py-2.5 px-2 text-right font-mono text-slate-900">
                  {totals.totalRollMtr > 0 ? totals.totalRollMtr.toLocaleString() : "—"}
                </td>
                <td className="py-2.5 px-2 text-right font-mono text-slate-900">
                  {totals.totalNetWt > 0 ? totals.totalNetWt.toFixed(1) : "—"}
                </td>
                <td className="py-2.5 px-2 text-right font-mono text-sky-800 bg-sky-100/50">
                  {totals.avgWeightGsm > 0 ? totals.avgWeightGsm.toFixed(1) : "—"}
                </td>
                <td colSpan={2} className="py-2.5 px-2 text-center text-slate-400">
                  —
                </td>
                <td className="py-2.5 px-2 text-right font-mono text-indigo-800 bg-indigo-100/50 font-bold">
                  {totals.totalCoverPatchOs > 0 ? totals.totalCoverPatchOs.toLocaleString() : "—"}
                </td>
                <td className="py-2.5 px-2 text-right font-mono text-indigo-800 bg-indigo-100/50 font-bold">
                  {totals.totalCoverPatchDs > 0 ? totals.totalCoverPatchDs.toLocaleString() : "—"}
                </td>
                <td className="py-2.5 px-2 text-right font-mono text-indigo-900 bg-indigo-100/60 font-bold">
                  {totals.totalValvePatch > 0 ? totals.totalValvePatch.toLocaleString() : "—"}
                </td>
                <td className="py-2.5 px-2 text-right font-mono text-emerald-800 bg-emerald-100/60 font-black text-sm">
                  {totals.totalProductionPcs > 0 ? totals.totalProductionPcs.toLocaleString() : "—"}
                </td>
                <td className="py-2.5 px-2 text-right font-mono text-teal-800 bg-teal-100/60 font-black text-sm">
                  {totals.totalProductionKg > 0 ? totals.totalProductionKg.toFixed(1) : "—"}
                </td>
                <td colSpan={2}></td>
              </tr>
            </tfoot>
          </table>
          </fieldset>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* MOBILE TOUCH FEED (<md) - ZERO DESKTOP REGRESSION                        */}
      {/* ========================================================================= */}
      <div className="block md:hidden space-y-4">
        {/* Mobile Toolbar */}
        <div className="bg-white border border-slate-200 rounded-xl p-3 shadow-2xs flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            {!isReadOnly && (
              <>
                <button
                  type="button"
                  onClick={handleAddRow}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-primary text-white text-xs font-bold shadow-xs active:scale-95 transition-all"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add Row</span>
                </button>
                <button
                  type="button"
                  onClick={handleAdd5Rows}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-700 text-xs font-semibold active:scale-95 transition-all"
                >
                  <Plus className="h-3.5 w-3.5 text-slate-400" />
                  <span>+5</span>
                </button>
                {canDelete && (
                  <button
                    type="button"
                    onClick={handleResetToBlank}
                    className="p-1.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-600 hover:text-rose-600 active:scale-95 transition-all"
                    title="Reset blank"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                  </button>
                )}
              </>
            )}
          </div>
          <span className="text-xs font-bold font-mono text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-full border border-emerald-200">
            {totals.totalProductionPcs.toLocaleString()} pcs
          </span>
        </div>

        {/* Mobile Cards List */}
        <fieldset disabled={isReadOnly} className="space-y-3 border-0 p-0 m-0 min-w-0 block">
          {entries.length === 0 ? (
            <div className="bg-white rounded-xl border border-dashed border-slate-300 p-8 text-center text-slate-400 text-xs">
              No entries in this report. Tap &quot;Add Row&quot; to begin.
            </div>
          ) : (
            entries.map((entry, index) => {
              const rowKey = getConvertexReportRowKey(entry, index);
              return (
                <div
                  key={index}
                  className="bg-white border border-slate-200/90 rounded-xl shadow-2xs overflow-hidden"
                >
                  {/* Card Header Strip */}
                  <div className="bg-slate-50/90 px-3.5 py-2 border-b border-slate-100 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="h-5 w-5 rounded-md bg-slate-900 text-white font-bold text-[10px] flex items-center justify-center">
                        {entry.sequence}
                      </span>
                      <span className="text-xs font-mono font-bold text-slate-900">
                        {entry.rollNumber ? entry.rollNumber : `Row ${index + 1}`}
                      </span>
                      {entry.loomNumber && (
                        <span className="text-[10px] text-sky-700 bg-sky-50 px-1.5 py-0.5 rounded border border-sky-200 font-mono">
                          Loom #{entry.loomNumber}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {entry.productionPcs > 0 && (
                        <span className="text-xs font-black font-mono text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200">
                          {entry.productionPcs.toLocaleString()} pcs
                        </span>
                      )}
                      {!isReadOnly && canDelete && (
                        <button
                          type="button"
                          onClick={() => handleRemoveRow(index)}
                          className="p-1 text-slate-400 hover:text-rose-600 rounded active:scale-90 transition-all"
                          title="Delete row"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="p-3.5 space-y-3 text-xs">
                    {/* Quality & Company */}
                    <div className="space-y-2">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Quality
                        </label>
                        <UniversalQualityInput
                          value={entry.quality || entry.partyName || ""}
                          onChange={(newVal) => {
                            handleCellChange(index, "quality", newVal);
                            handleCellChange(index, "partyName", newVal);
                          }}
                          onFocus={() => setFocusedCell(rowKey, "quality")}
                          onBlur={() => clearFocusedCell(rowKey, "quality")}
                          placeholder="Select quality..."
                          compact={false}
                          inputClassName="h-9 text-xs font-semibold"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                            Company Name
                          </label>
                          <input
                            type="text"
                            value={entry.companyName || ""}
                            onChange={(e) => handleCellChange(index, "companyName", e.target.value)}
                            onFocus={() => setFocusedCell(rowKey, "companyName")}
                            onBlur={() => clearFocusedCell(rowKey, "companyName")}
                            placeholder=""
                            className="w-full h-8 px-2.5 text-xs border border-slate-200 rounded-md focus:ring-1 focus:ring-primary"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                            Unit / Grade
                          </label>
                          <div className="grid grid-cols-2 gap-1">
                            <input
                              type="text"
                              value={entry.unitName || ""}
                              onChange={(e) => handleCellChange(index, "unitName", e.target.value)}
                              onFocus={() => setFocusedCell(rowKey, "unitName")}
                              onBlur={() => clearFocusedCell(rowKey, "unitName")}
                              placeholder="Unit"
                              className="w-full h-8 px-2 text-xs border border-slate-200 rounded-md focus:ring-1 focus:ring-primary"
                            />
                            <input
                              type="text"
                              value={entry.grade || ""}
                              onChange={(e) => handleCellChange(index, "grade", e.target.value)}
                              onFocus={() => setFocusedCell(rowKey, "grade")}
                              onBlur={() => clearFocusedCell(rowKey, "grade")}
                              placeholder="Grade"
                              className="w-full h-8 px-2 text-xs border border-slate-200 rounded-md focus:ring-1 focus:ring-primary"
                            />
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Roll No & Loom Details */}
                    <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-100 space-y-2">
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                            Roll Number
                          </label>
                          <input
                            type="text"
                            value={entry.rollNumber}
                            onChange={(e) => handleCellChange(index, "rollNumber", e.target.value)}
                            onFocus={() => setFocusedCell(rowKey, "rollNumber")}
                            onBlur={() => clearFocusedCell(rowKey, "rollNumber")}
                            placeholder=""
                            className="w-full h-8 px-2.5 text-xs font-mono font-bold border border-slate-200 rounded-md bg-white focus:ring-1 focus:ring-primary"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                            Loom Number
                          </label>
                          <input
                            type="text"
                            value={entry.loomNumber || ""}
                            onChange={(e) => handleCellChange(index, "loomNumber", e.target.value)}
                            onFocus={() => setFocusedCell(rowKey, "loomNumber")}
                            onBlur={() => clearFocusedCell(rowKey, "loomNumber")}
                            placeholder=""
                            className="w-full h-8 px-2.5 text-xs font-mono border border-slate-200 rounded-md bg-white focus:ring-1 focus:ring-primary"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-2 text-center pt-1">
                        <div>
                          <span className="text-[9px] uppercase font-bold text-slate-400 block">Roll Mtr</span>
                          <input
                            type="number"
                            step="any"
                            value={entry.rollMtr || ""}
                            onChange={(e) => handleCellChange(index, "rollMtr", e.target.value)}
                            onFocus={() => setFocusedCell(rowKey, "rollMtr")}
                            onBlur={() => clearFocusedCell(rowKey, "rollMtr")}
                            placeholder="0"
                            className="w-full h-7 text-center font-mono font-bold text-xs border border-slate-200 rounded bg-white"
                          />
                        </div>
                        <div>
                          <span className="text-[9px] uppercase font-bold text-slate-400 block">Net Wt (Kg)</span>
                          <input
                            type="number"
                            step="any"
                            value={entry.netWeight || ""}
                            onChange={(e) => handleCellChange(index, "netWeight", e.target.value)}
                            onFocus={() => setFocusedCell(rowKey, "netWeight")}
                            onBlur={() => clearFocusedCell(rowKey, "netWeight")}
                            placeholder="0"
                            className="w-full h-7 text-center font-mono font-bold text-xs border border-slate-200 rounded bg-white"
                          />
                        </div>
                        <div>
                          <span className="text-[9px] uppercase font-bold text-slate-400 block">Avg (g/m)</span>
                          <div className="h-7 flex items-center justify-center font-mono font-bold text-sky-800 bg-sky-50 rounded border border-sky-200 text-xs">
                            {entry.avgWeight ? entry.avgWeight.toFixed(1) : "—"}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Meter Readings & Patches */}
                    <div className="p-2.5 rounded-lg bg-indigo-50/30 border border-indigo-100 space-y-2">
                      <span className="text-[10px] font-bold uppercase text-indigo-900 tracking-wider block">
                        Meter Readings &amp; Patches
                      </span>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <span className="text-[10px] text-slate-500 block">Opening Reading</span>
                          <input
                            type="number"
                            step="any"
                            value={entry.openingMeterReading || ""}
                            onChange={(e) => handleCellChange(index, "openingMeterReading", e.target.value)}
                            onFocus={() => setFocusedCell(rowKey, "openingMeterReading")}
                            onBlur={() => clearFocusedCell(rowKey, "openingMeterReading")}
                            placeholder="0"
                            className="w-full h-7 px-2 text-xs font-mono border border-slate-200 rounded bg-white"
                          />
                        </div>
                        <div>
                          <span className="text-[10px] text-slate-500 block">Closing Reading</span>
                          <input
                            type="number"
                            step="any"
                            value={entry.closingMeterReading || ""}
                            onChange={(e) => handleCellChange(index, "closingMeterReading", e.target.value)}
                            onFocus={() => setFocusedCell(rowKey, "closingMeterReading")}
                            onBlur={() => clearFocusedCell(rowKey, "closingMeterReading")}
                            placeholder="0"
                            className="w-full h-7 px-2 text-xs font-mono border border-slate-200 rounded bg-white"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-2 text-center pt-1">
                        <div>
                          <span className="text-[9px] uppercase font-bold text-indigo-700 block">Cover OS</span>
                          <input
                            type="number"
                            step="any"
                            value={entry.coverPatchOs || ""}
                            onChange={(e) => handleCellChange(index, "coverPatchOs", e.target.value)}
                            onFocus={() => setFocusedCell(rowKey, "coverPatchOs")}
                            onBlur={() => clearFocusedCell(rowKey, "coverPatchOs")}
                            placeholder="0"
                            className="w-full h-7 text-center font-mono font-bold text-xs border border-indigo-200 rounded bg-white text-indigo-800"
                          />
                        </div>
                        <div>
                          <span className="text-[9px] uppercase font-bold text-indigo-700 block">Cover DS</span>
                          <input
                            type="number"
                            step="any"
                            value={entry.coverPatchDs || ""}
                            onChange={(e) => handleCellChange(index, "coverPatchDs", e.target.value)}
                            onFocus={() => setFocusedCell(rowKey, "coverPatchDs")}
                            onBlur={() => clearFocusedCell(rowKey, "coverPatchDs")}
                            placeholder="0"
                            className="w-full h-7 text-center font-mono font-bold text-xs border border-indigo-200 rounded bg-white text-indigo-800"
                          />
                        </div>
                        <div>
                          <span className="text-[9px] uppercase font-bold text-indigo-800 block">Valve</span>
                          <input
                            type="number"
                            step="any"
                            value={entry.valvePatch || ""}
                            onChange={(e) => handleCellChange(index, "valvePatch", e.target.value)}
                            onFocus={() => setFocusedCell(rowKey, "valvePatch")}
                            onBlur={() => clearFocusedCell(rowKey, "valvePatch")}
                            placeholder="0"
                            className="w-full h-7 text-center font-mono font-bold text-xs border border-indigo-200 rounded bg-white text-indigo-900"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Production Output Highlights */}
                    <div className="grid grid-cols-2 gap-2">
                      <div className="bg-emerald-50/50 p-2.5 rounded-lg border border-emerald-200">
                        <label className="block text-[10px] font-bold text-emerald-800 uppercase mb-0.5">
                          Production (Pcs)
                        </label>
                        <input
                          type="number"
                          value={entry.productionPcs || ""}
                          onChange={(e) => handleCellChange(index, "productionPcs", e.target.value)}
                          onFocus={() => setFocusedCell(rowKey, "productionPcs")}
                          onBlur={() => clearFocusedCell(rowKey, "productionPcs")}
                          placeholder="0"
                          className="w-full h-8 px-2 font-mono font-black text-sm text-emerald-900 bg-white border border-emerald-300 rounded focus:ring-1 focus:ring-emerald-500"
                        />
                      </div>
                      <div className="bg-teal-50/50 p-2.5 rounded-lg border border-teal-200">
                        <label className="block text-[10px] font-bold text-teal-800 uppercase mb-0.5">
                          Production (Kg)
                        </label>
                        <input
                          type="number"
                          step="any"
                          value={entry.productionKg || ""}
                          onChange={(e) => handleCellChange(index, "productionKg", e.target.value)}
                          onFocus={() => setFocusedCell(rowKey, "productionKg")}
                          onBlur={() => clearFocusedCell(rowKey, "productionKg")}
                          placeholder="0.00"
                          className="w-full h-8 px-2 font-mono font-black text-sm text-teal-900 bg-white border border-teal-300 rounded focus:ring-1 focus:ring-teal-500"
                        />
                      </div>
                    </div>

                    {/* Remarks Input */}
                    <div>
                      <input
                        type="text"
                        value={entry.remarks || ""}
                        onChange={(e) => handleCellChange(index, "remarks", e.target.value)}
                        onFocus={() => setFocusedCell(rowKey, "remarks")}
                        onBlur={() => clearFocusedCell(rowKey, "remarks")}
                        placeholder="Row remarks or defects..."
                        className="w-full h-8 px-2.5 text-xs border border-slate-200 rounded-md focus:ring-1 focus:ring-primary"
                      />
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </fieldset>

        {/* Mobile Sticky Actions Bar */}
        <div className="sticky bottom-3 z-20 bg-slate-900 text-white rounded-2xl p-3 shadow-xl border border-slate-800 flex items-center justify-between gap-3">
          <div className="leading-tight">
            <span className="text-[10px] uppercase font-bold text-slate-400 block">Total Shift Bag Output</span>
            <div className="flex items-center gap-2">
              <span className="text-base font-black font-mono text-emerald-400">
                {totals.totalProductionPcs.toLocaleString()} <span className="text-xs font-normal">pcs</span>
              </span>
              <span className="text-xs text-slate-400 font-mono">
                ({totals.totalProductionKg.toFixed(1)} kg)
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setIsPrintModalOpen(true)}
              className="h-9 px-3 rounded-xl border border-slate-700 bg-slate-800 text-slate-200 text-xs font-semibold flex items-center gap-1"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>Print</span>
            </button>
            {!isReadOnly && (
              <button
                type="button"
                onClick={() => executeSave("SUBMITTED")}
                disabled={saving}
                className="h-9 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-xs flex items-center gap-1.5"
              >
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileCheck className="h-3.5 w-3.5" />}
                <span>Submit</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Remarks Section */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs">
        <label className="block text-xs font-semibold uppercase text-slate-600 mb-2">
          Shift Remarks & Observations
        </label>
        <textarea
          rows={2}
          disabled={isReadOnly}
          value={remarks}
          onChange={(e) => {
            setRemarks(e.target.value);
            markDirtyAndTriggerAutoSave();
          }}
          placeholder="Record downtime reasons, machine maintenance, quality checks, roll defects..."
          className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:ring-2 focus:ring-primary/20 focus:border-primary resize-none disabled:bg-slate-50"
        />
      </div>

      {/* Print & Preview Modal */}
      {isPrintModalOpen && (
        <ConvertexReportPrintModal
          open={isPrintModalOpen}
          onOpenChange={setIsPrintModalOpen}
          data={reportDataForPrint}
        />
      )}
    </div>
  );
}
