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
  Loader2,
  Scissors,
  Calendar,
  Clock,
  User,
  FileCheck,
  ArrowDownToLine,
} from "lucide-react";
import {
  ConvertexWastageEntryItem,
  ConvertexWastageReportData,
  calculateConvertexWastageRow,
  computeConvertexWastageTotals,
} from "@/lib/convertex/convertex-types";
import {
  FocusedConvertexWastageCell,
  getConvertexWastageRowKey,
  reconcileServerConvertexWastageEntries,
  serializeConvertexWastagePayload,
} from "@/lib/convertex/convertex-wastage-google-docs-sync";
import dynamic from "next/dynamic";
import { exportConvertexWastageReportExcel } from "@/lib/convertex/convertex-export";
import { UniversalQualityInput } from "@/components/ui/UniversalQualityInput";
import { UniversalPersonnelInput } from "@/components/ui/UniversalPersonnelInput";
import { UniversalShiftSelector } from "@/components/production/UniversalShiftSelector";
import { ConversionRollSelector } from "@/components/production/ConversionRollSelector";
import { AvailableConversionRoll } from "@/lib/production/conversion-roll-selection";
import {
  formatConversionCompanyDisplay,
  LinkedConversionProductionEntry,
  mergeLinkedProductionWithWastageEntries,
} from "@/lib/production/conversion-wastage-sync";
import { useProductionRealtime } from "@/hooks/useProductionRealtime";
import { useDebouncedAutoSave } from "@/hooks/useDebouncedAutoSave";
import { RealtimeSyncBadge } from "@/components/production/RealtimeSyncBadge";
import { AutoSaveStatusPill } from "@/components/production/AutoSaveStatusPill";
import { useModulePermissions } from "@/components/providers/PermissionsProvider";

const ConvertexWastagePrintModal = dynamic(
  () => import("./ConvertexWastagePrintModal").then((m) => m.ConvertexWastagePrintModal),
  { ssr: false }
);

function createEmptyWastageRow(sequence: number): ConvertexWastageEntryItem {
  return {
    sequence,
    rollNumber: "",
    quality: "",
    companyName: "",
    productionKg: 0,
    loomWasteKg: 0,
    loomWastePct: 0,
    lamWasteKg: 0,
    lamWastePct: 0,
    printWasteKg: 0,
    printWastePct: 0,
    machineWasteKg: 0,
    machineWastePct: 0,
    coverPatchWasteKg: 0,
    coverPatchWastePct: 0,
    totalWasteKg: 0,
    totalWastePct: 0,
    netProductionKg: 0,
    remarks: "",
  };
}

export function ConvertexWastageClient() {
  const { canWrite, canDelete } = useModulePermissions(["CONVERTEX", "PRODUCTION"]);
  const [date, setDate] = useState<string>(() => format(new Date(), "yyyy-MM-dd"));
  const [shiftName, setShiftName] = useState<string>("Day Shift");
  const [machineNo, setMachineNo] = useState<string>("Convertex-1");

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

  const [entries, setEntries] = useState<ConvertexWastageEntryItem[]>(() => [
    createEmptyWastageRow(1),
    createEmptyWastageRow(2),
    createEmptyWastageRow(3),
    createEmptyWastageRow(4),
    createEmptyWastageRow(5),
  ]);

  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [isPrintModalOpen, setIsPrintModalOpen] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);

  // Linked daily production rolls available for auto-sync
  const [linkedProductionEntries, setLinkedProductionEntries] = useState<LinkedConversionProductionEntry[]>([]);
  const [availableRolls, setAvailableRolls] = useState<AvailableConversionRoll[]>([]);

  const canWriteRef = useRef(canWrite);
  canWriteRef.current = canWrite;

  const fetchAvailableRolls = useCallback(async (query: string = "") => {
    try {
      const res = await fetch(
        `/api/production/convertex/available-rolls?limit=400&search=${encodeURIComponent(query)}`
      );
      if (res.ok) {
        const json = await res.json();
        if (json.success && Array.isArray(json.rolls)) {
          setAvailableRolls(json.rolls);
        }
      }
    } catch {
      // Non-critical lookup failure
    }
  }, []);

  useEffect(() => {
    void fetchAvailableRolls();
  }, [fetchAvailableRolls]);

  const tableContainerRef = useRef<HTMLDivElement>(null);
  const lastUserEditTimeRef = useRef<number>(0);

  // Google Docs Concurrent Sync & Typing Isolation Refs
  const lastSavedPayloadRef = useRef<string>("");
  const hasUnsavedLocalEditsRef = useRef<boolean>(false);
  const activeFocusedCellRef = useRef<FocusedConvertexWastageCell | null>(null);
  const deletedEntryIdsRef = useRef<Set<string>>(new Set());

  const operatorNameRef = useRef(operatorName);
  operatorNameRef.current = operatorName;
  const supervisorNameRef = useRef(supervisorName);
  supervisorNameRef.current = supervisorName;

  const [, setFocusedCellState] = useState<FocusedConvertexWastageCell | null>(null);

  const setFocusedCell = useCallback((rowKey: string, field: keyof ConvertexWastageEntryItem) => {
    const next = { rowKey, field };
    activeFocusedCellRef.current = next;
    setFocusedCellState(next);
  }, []);

  const clearFocusedCell = useCallback((rowKey: string, field: keyof ConvertexWastageEntryItem) => {
    if (
      activeFocusedCellRef.current?.rowKey === rowKey &&
      activeFocusedCellRef.current?.field === field
    ) {
      activeFocusedCellRef.current = null;
      setFocusedCellState(null);
    }
  }, []);

  // Ref to hold latest state for debounced auto-save
  const latestDataRef = useRef({
    date,
    shiftName,
    machineNo,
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
      operatorName,
      supervisorName,
      status,
      remarks,
      entries,
    };
  }, [date, shiftName, machineNo, operatorName, supervisorName, status, remarks, entries]);

  // Close fullscreen on Escape
  useEffect(() => {
    if (!isFullscreen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsFullscreen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isFullscreen]);

  const realtime = useProductionRealtime({
    module: "convertex",
    sheet: "wastage",
    date,
    shift: shiftName,
    onSync: (event?: { clientId?: string | null }) => {
      // Echo suppression: Ignore notifications originating from this client session
      if (event?.clientId && event.clientId === realtime.clientId) return;
      if (Date.now() - lastUserEditTimeRef.current < 2500 && activeFocusedCellRef.current) return;
      void fetchReportData(true);
    },
  });

  const realtimeClientIdRef = useRef(realtime.clientId);
  realtimeClientIdRef.current = realtime.clientId;
  const broadcastSyncRef = useRef(realtime.broadcastSync);
  broadcastSyncRef.current = realtime.broadcastSync;
  const markLocalEditRef = useRef(realtime.markLocalEdit);
  markLocalEditRef.current = realtime.markLocalEdit;

  const hasRowData = useCallback((e: ConvertexWastageEntryItem) => {
    return Boolean(
      (e.rollNumber && e.rollNumber.trim()) ||
      (e.quality && e.quality.trim()) ||
      (e.companyName && e.companyName.trim()) ||
      Number(e.productionKg) > 0 ||
      Number(e.loomWasteKg) > 0 ||
      Number(e.lamWasteKg) > 0 ||
      Number(e.printWasteKg) > 0 ||
      Number(e.machineWasteKg) > 0 ||
      Number(e.coverPatchWasteKg) > 0 ||
      (e.remarks && e.remarks.trim())
    );
  }, []);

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

      if (!hasAnyData && deletedEntryIdsRef.current.size === 0) return "skipped";

      const serializedSnapshot = serializeConvertexWastagePayload(current, filledEntries);
      if (serializedSnapshot === lastSavedPayloadRef.current && deletedEntryIdsRef.current.size === 0) {
        hasUnsavedLocalEditsRef.current = false;
        return "skipped";
      }

      const bodyStr = JSON.stringify({
        date: current.date,
        shiftName: current.shiftName,
        machineNo: current.machineNo,
        operatorName: current.operatorName.trim() || undefined,
        supervisorName: current.supervisorName.trim() || undefined,
        status: current.status,
        remarks: current.remarks.trim() || undefined,
        clientId: realtimeClientIdRef.current,
        deletedEntryIds: Array.from(deletedEntryIdsRef.current),
        ...computeConvertexWastageTotals(current.entries),
        entries: filledEntries.map((e, idx) => ({ ...e, sequence: idx + 1 })),
      });

      const res = await fetch("/api/production/convertex/wastage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: bodyStr,
        keepalive: keepalive && bodyStr.length <= 60000,
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json?.error || "Failed to save Convertex wastage report");
      }

      lastSavedPayloadRef.current = serializedSnapshot;
      hasUnsavedLocalEditsRef.current = false;
      deletedEntryIdsRef.current.clear();

      if (Array.isArray(json.report?.entries)) {
        const returnedEntries: ConvertexWastageEntryItem[] = json.report.entries.map((e: any, idx: number) =>
          calculateConvertexWastageRow({ ...e, sequence: idx + 1 })
        );
        setEntries((prev) => {
          const reconciled = reconcileServerConvertexWastageEntries({
            localEntries: prev,
            incomingEntries: returnedEntries,
            focusedCell: activeFocusedCellRef.current,
            hasUnsavedLocalEdits: hasUnsavedLocalEditsRef.current,
            deletedEntryIds: deletedEntryIdsRef.current,
          });
          while (reconciled.length < 5) {
            reconciled.push(createEmptyWastageRow(reconciled.length + 1));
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
  const autoSaveMarkDirtyRef = useRef(autoSave.markDirtyAndSchedule);
  autoSaveMarkDirtyRef.current = autoSave.markDirtyAndSchedule;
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
      createEmptyWastageRow(1),
      createEmptyWastageRow(2),
      createEmptyWastageRow(3),
      createEmptyWastageRow(4),
      createEmptyWastageRow(5),
    ]);
  }, [autoSave]);

  // Fetch wastage report & linked production rolls (never triggered by operator/supervisor edits!)
  const fetchReportData = useCallback(async (silent: boolean = false) => {
    const reqScope = `${date}|${shiftName}|${machineNo}`;
    const reqId = !silent ? ++fetchSeqRef.current : fetchSeqRef.current;
    if (!silent) {
      setLoading(true);
      autoSaveResetRef.current?.(null);
    }

    try {
      const res = await fetch(
        `/api/production/convertex/wastage?date=${date}&shiftName=${encodeURIComponent(
          shiftName
        )}&machineNo=${encodeURIComponent(machineNo)}&_t=${Date.now()}`,
        { cache: "no-store" }
      );
      const json = await res.json();
      if (reqScope !== scopeKeyRef.current || (!silent && reqId !== fetchSeqRef.current)) return;

      const linkedRows: LinkedConversionProductionEntry[] = Array.isArray(
        json.linkedProduction?.entries
      )
        ? json.linkedProduction.entries
        : [];

      if (json.linkedProduction) {
        setLinkedProductionEntries(linkedRows);
        if (!hasUnsavedLocalEditsRef.current) {
          if (!operatorNameRef.current && json.linkedProduction.operatorName) {
            setOperatorName(json.linkedProduction.operatorName);
          }
          if (!supervisorNameRef.current && json.linkedProduction.supervisorName) {
            setSupervisorName(json.linkedProduction.supervisorName);
          }
        }
      } else {
        setLinkedProductionEntries([]);
      }

      if (json.success && json.report) {
        const rep = json.report;
        const reportLocked = rep.status === "APPROVED";
        if (!hasUnsavedLocalEditsRef.current) {
          setStatus(rep.status || "DRAFT");
          if (rep.operatorName) setOperatorName(rep.operatorName);
          if (rep.supervisorName) setSupervisorName(rep.supervisorName);
          setRemarks(rep.remarks || "");
        }

        const incomingEntries: ConvertexWastageEntryItem[] =
          Array.isArray(rep.entries) && rep.entries.length > 0
            ? rep.entries.map((e: any, idx: number) =>
                calculateConvertexWastageRow({
                  ...e,
                  sequence: idx + 1,
                })
              )
            : [];

        let syncedChanged = false;
        setEntries((prev) => {
          const reconciled = reconcileServerConvertexWastageEntries({
            localEntries: prev,
            incomingEntries,
            focusedCell: activeFocusedCellRef.current,
            hasUnsavedLocalEdits: hasUnsavedLocalEditsRef.current,
            deletedEntryIds: deletedEntryIdsRef.current,
          });

          let finalEntries = reconciled;
          if (!reportLocked && linkedRows.length > 0) {
            const merged = mergeLinkedProductionWithWastageEntries({
              existingEntries: reconciled,
              linkedProductionEntries: linkedRows,
              calculateRow: calculateConvertexWastageRow,
              deletedEntryKeys: deletedEntryIdsRef.current,
            });
            finalEntries = merged.entries;
            syncedChanged = merged.changed;
          }

          while (finalEntries.length < 5) {
            finalEntries.push(createEmptyWastageRow(finalEntries.length + 1));
          }
          if (!hasUnsavedLocalEditsRef.current) {
            lastSavedPayloadRef.current = serializeConvertexWastagePayload(rep, incomingEntries);
          }
          return finalEntries;
        });

        if (syncedChanged && canWriteRef.current && !reportLocked) {
          hasUnsavedLocalEditsRef.current = true;
          autoSaveMarkDirtyRef.current?.();
        } else if (!hasUnsavedLocalEditsRef.current) {
          autoSaveResetRef.current?.(new Date(rep.updatedAt || Date.now()));
        }
      } else if (!hasUnsavedLocalEditsRef.current) {
        setStatus("DRAFT");
        setRemarks("");
        if (linkedRows.length > 0) {
          const merged = mergeLinkedProductionWithWastageEntries({
            existingEntries: [],
            linkedProductionEntries: linkedRows,
            calculateRow: calculateConvertexWastageRow,
            deletedEntryKeys: deletedEntryIdsRef.current,
          });
          const initialRows = [...merged.entries];
          while (initialRows.length < 5) {
            initialRows.push(createEmptyWastageRow(initialRows.length + 1));
          }
          setEntries(initialRows);
          lastSavedPayloadRef.current = "";
          if (merged.changed && canWriteRef.current) {
            hasUnsavedLocalEditsRef.current = true;
            autoSaveMarkDirtyRef.current?.();
          } else {
            autoSaveResetRef.current?.(null);
          }
        } else {
          setEntries([
            createEmptyWastageRow(1),
            createEmptyWastageRow(2),
            createEmptyWastageRow(3),
            createEmptyWastageRow(4),
            createEmptyWastageRow(5),
          ]);
          lastSavedPayloadRef.current = "";
          autoSaveResetRef.current?.(null);
        }
      }
    } catch (err: any) {
      if (!silent && reqId === fetchSeqRef.current) toast.error(err.message || "Failed to load Convertex wastage report");
    } finally {
      if (!silent && reqId === fetchSeqRef.current) setLoading(false);
    }
  }, [date, shiftName, machineNo]);

  useEffect(() => {
    void fetchReportData(false);
  }, [fetchReportData]);

  // Also refresh automatically when Daily Production saves rolls for this date/shift
  useProductionRealtime({
    module: "convertex",
    sheet: "daily-report",
    date,
    shift: shiftName,
    onSync: () => {
      if (Date.now() - lastUserEditTimeRef.current < 2500 && activeFocusedCellRef.current) return;
      void fetchReportData(true);
    },
  });

  // Catch-up upon tab wake-up silently without clobbering dirty edits
  useEffect(() => {
    const handleVisibilityCatchup = () => {
      if (document.visibilityState === "visible") {
        void fetchReportData(true);
      }
    };
    const handleFocusCatchup = () => {
      void fetchReportData(true);
    };

    document.addEventListener("visibilitychange", handleVisibilityCatchup);
    window.addEventListener("focus", handleFocusCatchup);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityCatchup);
      window.removeEventListener("focus", handleFocusCatchup);
    };
  }, [fetchReportData]);

  const isAutoSaving = autoSave.isAutoSaving;
  const autoSaveError = autoSave.autoSaveError;
  const lastSavedAt = autoSave.lastAutoSavedAt;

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

      autoSave.cancel();
      setSaving(true);
      const newStatus = targetStatus;

      try {
        const payload = {
          date: current.date,
          shiftName: current.shiftName,
          machineNo: current.machineNo,
          operatorName: current.operatorName.trim() || undefined,
          supervisorName: current.supervisorName.trim() || undefined,
          status: newStatus,
          remarks: current.remarks.trim() || undefined,
          clientId: realtimeClientIdRef.current,
          deletedEntryIds: Array.from(deletedEntryIdsRef.current),
          ...computeConvertexWastageTotals(current.entries),
          entries: filledEntries.map((e, idx) => ({ ...e, sequence: idx + 1 })),
        };

        const res = await fetch("/api/production/convertex/wastage", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });

        const json = await res.json();
        if (!res.ok || !json.success) {
          throw new Error(json?.error || "Failed to save Convertex wastage report");
        }

        lastSavedPayloadRef.current = serializeConvertexWastagePayload(
          { ...current, status: newStatus },
          filledEntries
        );
        hasUnsavedLocalEditsRef.current = false;
        deletedEntryIdsRef.current.clear();
        setStatus(newStatus);
        autoSave.reset(new Date());

        broadcastSyncRef.current?.({
          action: "SUBMIT",
          date: current.date,
          shift: current.shiftName,
        });

        toast.success("Convertex wastage report submitted successfully!");
      } catch (err: any) {
        console.error("Convertex wastage save error:", err);
        toast.error(err.message || "Failed to save Convertex wastage report");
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

  // Sync rolls from Daily Production without wiping logged wastage weights
  const handleImportFromProduction = useCallback(() => {
    if (linkedProductionEntries.length === 0) {
      toast.info("No production rolls found for this Date, Shift, and Machine.");
      return;
    }

    const merged = mergeLinkedProductionWithWastageEntries({
      existingEntries: latestDataRef.current.entries,
      linkedProductionEntries,
      calculateRow: calculateConvertexWastageRow,
    });
    const next = [...merged.entries];
    while (next.length < 5) {
      next.push(createEmptyWastageRow(next.length + 1));
    }
    setEntries(next);

    if (merged.changed) {
      markDirtyAndTriggerAutoSave();
      toast.success(
        `Synced ${linkedProductionEntries.length} shift rolls (+${merged.addedCount} new, ${merged.updatedCount} updated)`
      );
    } else {
      toast.info(`All ${linkedProductionEntries.length} shift rolls are already up to date`);
    }
  }, [linkedProductionEntries, markDirtyAndTriggerAutoSave]);

  // Select a roll manually from dropdown & auto-fetch Quality + Company Name
  const handleSelectRoll = useCallback(
    (index: number, rollNumber: string, selectedRoll?: AvailableConversionRoll) => {
      setEntries((prev) => {
        const next = [...prev];
        const current = next[index];
        if (!selectedRoll) {
          next[index] = calculateConvertexWastageRow({
            ...current,
            rollNumber,
          });
          return next;
        }

        const singleLinked =
          selectedRoll.linkedParties?.length === 1
            ? selectedRoll.linkedParties[0]
            : undefined;
        const companyDisplay = formatConversionCompanyDisplay(
          selectedRoll.companyName || singleLinked?.companyName,
          selectedRoll.unitName || singleLinked?.unitName
        );
        const productionKg =
          current.productionKg > 0
            ? current.productionKg
            : Number(selectedRoll.netWeight) || 0;

        next[index] = calculateConvertexWastageRow({
          ...current,
          rollNumber: selectedRoll.rollNumber || rollNumber,
          quality: selectedRoll.quality || current.quality,
          companyName: companyDisplay || current.companyName || "",
          productionKg,
        });
        return next;
      });
      markDirtyAndTriggerAutoSave();
    },
    [markDirtyAndTriggerAutoSave]
  );

  // Cell change
  const handleCellChange = useCallback(
    (
      index: number,
      field: keyof ConvertexWastageEntryItem,
      value: any
    ) => {
      setEntries((prev) => {
        const next = [...prev];
        const updatedRow = { ...next[index], [field]: value };
        next[index] = calculateConvertexWastageRow(updatedRow);
        return next;
      });
      markDirtyAndTriggerAutoSave();
    },
    [markDirtyAndTriggerAutoSave]
  );

  // Add row
  const handleAddRow = useCallback(() => {
    setEntries((prev) => [...prev, createEmptyWastageRow(prev.length + 1)]);
    markDirtyAndTriggerAutoSave();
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
          return [createEmptyWastageRow(1)];
        }
        return prev
          .filter((_, i) => i !== index)
          .map((row, i) => ({ ...row, sequence: i + 1 }));
      });
      markDirtyAndTriggerAutoSave();
    },
    [markDirtyAndTriggerAutoSave]
  );

  // Totals
  const totals = useMemo(() => computeConvertexWastageTotals(entries), [entries]);

  const reportDataForPrint: ConvertexWastageReportData = useMemo(() => {
    return {
      date,
      shiftName,
      machineNo,
      operatorName,
      supervisorName,
      status,
      remarks,
      ...totals,
      entries,
    };
  }, [date, shiftName, machineNo, operatorName, supervisorName, status, remarks, totals, entries]);

  return (
    <div className="space-y-5 font-sans pb-16">
      {/* Control Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-100 pb-5">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-rose-600">
                Wastage Accounting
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

              <AutoSaveStatusPill
                autoSaving={isAutoSaving}
                lastAutoSavedAt={lastSavedAt}
                saveError={autoSaveError}
                onRetry={() => void autoSave.flush()}
                savedPrefix="All saved"
              />
            </div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 mt-1">
              Convertex Wastage Report
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <RealtimeSyncBadge
              isConnected={realtime.isConnected}
              lastUpdatedBy={realtime.lastUpdatedBy}
              lastUpdatedAt={realtime.lastUpdatedAt}
              lastAction={realtime.lastAction}
              isSelfUpdate={realtime.isSelfUpdate}
            />

            {!isReadOnly && linkedProductionEntries.length > 0 && (
              <button
                type="button"
                onClick={handleImportFromProduction}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-primary/30 bg-primary/10 hover:bg-primary/20 text-primary rounded-lg text-xs font-bold shadow-xs transition-colors"
                title="Import rolls and production kg from Daily Production sheet"
              >
                <ArrowDownToLine className="w-4 h-4 text-primary" />
                Sync Rolls ({linkedProductionEntries.length})
              </button>
            )}

            <button
              onClick={() => fetchReportData()}
              disabled={loading}
              className="p-2 border border-slate-200 rounded-lg hover:bg-slate-50 text-slate-600 transition-colors"
              title="Refresh sheet"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
            </button>

            <button
              type="button"
              onClick={() => exportConvertexWastageReportExcel(reportDataForPrint)}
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
                Submit Wastage
              </button>
            )}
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
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
        <div className="bg-white border border-teal-200 bg-teal-50/20 rounded-xl p-3 shadow-xs">
          <div className="text-[10px] font-semibold uppercase text-teal-700 tracking-wider">Prod (Kg)</div>
          <div className="text-lg font-bold font-mono text-teal-900 mt-1">{totals.totalProductionKg.toFixed(1)}</div>
          <div className="text-[9px] text-teal-600/80 mt-0.5">Input Wt</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3 shadow-xs">
          <div className="text-[10px] font-semibold uppercase text-slate-600 tracking-wider">Loom Waste</div>
          <div className="text-lg font-bold font-mono text-slate-900 mt-1">{totals.totalLoomWasteKg.toFixed(1)}</div>
          <div className="text-[9px] text-slate-400 mt-0.5">{totals.totalLoomWastePct.toFixed(2)}%</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3 shadow-xs">
          <div className="text-[10px] font-semibold uppercase text-slate-600 tracking-wider">Lam Waste</div>
          <div className="text-lg font-bold font-mono text-slate-900 mt-1">{totals.totalLamWasteKg.toFixed(1)}</div>
          <div className="text-[9px] text-slate-400 mt-0.5">{totals.totalLamWastePct.toFixed(2)}%</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3 shadow-xs">
          <div className="text-[10px] font-semibold uppercase text-slate-600 tracking-wider">Print Waste</div>
          <div className="text-lg font-bold font-mono text-slate-900 mt-1">{totals.totalPrintWasteKg.toFixed(1)}</div>
          <div className="text-[9px] text-slate-400 mt-0.5">{totals.totalPrintWastePct.toFixed(2)}%</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3 shadow-xs">
          <div className="text-[10px] font-semibold uppercase text-slate-600 tracking-wider">Machine Waste</div>
          <div className="text-lg font-bold font-mono text-slate-900 mt-1">{totals.totalMachineWasteKg.toFixed(1)}</div>
          <div className="text-[9px] text-slate-400 mt-0.5">{totals.totalMachineWastePct.toFixed(2)}%</div>
        </div>

        <div className="bg-white border border-indigo-200 bg-indigo-50/20 rounded-xl p-3 shadow-xs">
          <div className="text-[10px] font-semibold uppercase text-indigo-700 tracking-wider">Cover Patch Wst</div>
          <div className="text-lg font-bold font-mono text-indigo-900 mt-1">{totals.totalCoverPatchWasteKg.toFixed(1)}</div>
          <div className="text-[9px] text-indigo-600 mt-0.5">{totals.totalCoverPatchWastePct.toFixed(2)}%</div>
        </div>

        <div className="bg-white border border-rose-200 bg-rose-50/25 rounded-xl p-3 shadow-xs">
          <div className="text-[10px] font-semibold uppercase text-rose-700 tracking-wider">Total Waste</div>
          <div className="text-lg font-bold font-mono text-rose-900 mt-1">{totals.totalWastageKg.toFixed(1)}</div>
          <div className="text-[9px] text-rose-600 font-bold mt-0.5">{totals.totalWastagePct.toFixed(2)}%</div>
        </div>

        <div className="bg-white border border-emerald-200 bg-emerald-50/25 rounded-xl p-3 shadow-xs">
          <div className="text-[10px] font-semibold uppercase text-emerald-700 tracking-wider">Net Prod (Kg)</div>
          <div className="text-lg font-bold font-mono text-emerald-900 mt-1">{totals.totalNetProductionKg.toFixed(1)}</div>
          <div className="text-[9px] text-emerald-600/80 mt-0.5">Finished Wt</div>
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
              title={isFullscreen ? "Collapse view (Esc)" : "Expand view"}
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
              <button
                onClick={handleAddRow}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary hover:bg-primary/90 text-white text-xs font-bold shadow-xs transition-colors"
              >
                <Plus className="h-4 w-4" />
                Add Row
              </button>
            )}
          </div>

          <div className="flex items-center gap-3 text-xs text-slate-500">
            <span className="font-semibold text-slate-700">
              {entries.length} {entries.length === 1 ? "roll" : "rolls"}
            </span>
            <span>•</span>
            <span className="text-rose-700 font-bold">
              Total Waste: {totals.totalWastageKg.toFixed(1)} kg ({totals.totalWastagePct.toFixed(2)}%)
            </span>
          </div>
        </div>

        {/* Scrollable Table */}
        <div className="overflow-x-auto flex-1 max-h-[680px]">
          <fieldset disabled={isReadOnly} className="border-0 p-0 m-0 min-w-0 block">
          <table className="w-full text-left text-xs border-collapse min-w-[2100px]">
            <thead className="bg-slate-900 text-white font-semibold text-[11px] sticky top-0 z-10 uppercase tracking-wider">
              <tr>
                <th rowSpan={2} className="py-2 px-2 text-center w-12 border-r border-slate-800">Sl. No.</th>
                <th rowSpan={2} className="py-2 px-2 text-left min-w-[185px] border-r border-slate-800">Roll Number</th>
                <th rowSpan={2} className="py-2 px-2 text-left min-w-[190px] border-r border-slate-800 bg-slate-800 text-amber-300">Quality</th>
                <th rowSpan={2} className="py-2 px-2 text-left min-w-[170px] border-r border-slate-800">Company Name</th>
                <th rowSpan={2} className="py-2 px-2 text-right w-32 border-r border-slate-800 bg-teal-950 text-teal-300">Production (Kg)</th>
                <th colSpan={2} className="py-1 px-2 text-center border-r border-slate-800 bg-sky-950">Loom Wastage</th>
                <th colSpan={2} className="py-1 px-2 text-center border-r border-slate-800 bg-cyan-950">Lam Wastage</th>
                <th colSpan={2} className="py-1 px-2 text-center border-r border-slate-800 bg-indigo-950">Print Wastage</th>
                <th colSpan={2} className="py-1 px-2 text-center border-r border-slate-800 bg-amber-950">Machine Wastage</th>
                <th colSpan={2} className="py-1 px-2 text-center border-r border-slate-800 bg-purple-950">Cover Patch Wastage</th>
                <th colSpan={2} className="py-1 px-2 text-center border-r border-slate-800 bg-red-950 text-red-300">Total Waste</th>
                <th rowSpan={2} className="py-2 px-2 text-right w-32 border-r border-slate-800 bg-emerald-950 text-emerald-300">Net Prod (Kg)</th>
                <th rowSpan={2} className="py-2 px-2 text-left min-w-[140px] border-r border-slate-800">Remarks</th>
                <th rowSpan={2} className="py-2 px-2 text-center w-12">Act</th>
              </tr>
              <tr>
                <th className="py-1 px-2 text-right w-20 border-r border-slate-800 bg-sky-900/90 text-[10px]">Kg</th>
                <th className="py-1 px-2 text-right w-16 border-r border-slate-800 bg-sky-900/90 text-[10px]">%</th>
                <th className="py-1 px-2 text-right w-20 border-r border-slate-800 bg-cyan-900/90 text-[10px]">Kg</th>
                <th className="py-1 px-2 text-right w-16 border-r border-slate-800 bg-cyan-900/90 text-[10px]">%</th>
                <th className="py-1 px-2 text-right w-20 border-r border-slate-800 bg-indigo-900/90 text-[10px]">Kg</th>
                <th className="py-1 px-2 text-right w-16 border-r border-slate-800 bg-indigo-900/90 text-[10px]">%</th>
                <th className="py-1 px-2 text-right w-20 border-r border-slate-800 bg-amber-900/90 text-[10px]">Kg</th>
                <th className="py-1 px-2 text-right w-16 border-r border-slate-800 bg-amber-900/90 text-[10px]">%</th>
                <th className="py-1 px-2 text-right w-20 border-r border-slate-800 bg-purple-900/90 text-[10px]">Kg</th>
                <th className="py-1 px-2 text-right w-16 border-r border-slate-800 bg-purple-900/90 text-[10px]">%</th>
                <th className="py-1 px-2 text-right w-24 border-r border-slate-800 bg-red-900/90 text-[10px]">Kg</th>
                <th className="py-1 px-2 text-right w-20 border-r border-slate-800 bg-red-900/90 text-[10px]">%</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 font-medium">
              {entries.map((entry, index) => {
                const rowKey = getConvertexWastageRowKey(entry, index);
                return (
                  <tr
                    key={index}
                    className={`hover:bg-rose-50/30 transition-colors ${
                      index % 2 === 1 ? "bg-slate-50/40" : "bg-white"
                    }`}
                  >
                    {/* Sequence */}
                    <td className="py-1.5 px-2 text-center font-bold text-slate-500 border-r border-slate-200">
                      {entry.sequence}
                    </td>

                    {/* Roll Number */}
                    <td className="py-1 px-1.5 border-r border-slate-200 min-w-[185px]">
                      <ConversionRollSelector
                        value={entry.rollNumber || ""}
                        availableRolls={availableRolls}
                        alreadySelectedRollNumbers={entries
                          .map((e) => (e.rollNumber || "").trim())
                          .filter(Boolean)}
                        onChange={(rn, selectedRoll) =>
                          handleSelectRoll(index, rn, selectedRoll)
                        }
                        disabled={isReadOnly}
                      />
                    </td>

                    {/* Quality */}
                    <td className="py-1 px-1 border-r border-slate-200 bg-amber-50/20 min-w-[190px]">
                      <UniversalQualityInput
                        value={entry.quality}
                        onChange={(newVal) => handleCellChange(index, "quality", newVal)}
                        onFocus={() => setFocusedCell(rowKey, "quality")}
                        onBlur={() => clearFocusedCell(rowKey, "quality")}
                        placeholder="— Quality —"
                        compact={true}
                        inputClassName="h-7 text-xs font-semibold text-slate-800"
                      />
                    </td>

                    {/* Company Name */}
                    <td className="py-1 px-1 border-r border-slate-200 min-w-[170px]">
                      <input
                        type="text"
                        value={entry.companyName || ""}
                        onChange={(e) => handleCellChange(index, "companyName", e.target.value)}
                        onFocus={() => setFocusedCell(rowKey, "companyName")}
                        onBlur={() => clearFocusedCell(rowKey, "companyName")}
                        placeholder="Company..."
                        className="w-full px-2 py-1 text-xs font-medium text-slate-700 border border-transparent hover:border-slate-300 focus:border-primary focus:bg-white rounded transition-colors"
                      />
                    </td>

                    {/* Production in Kg */}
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

                    {/* Loom Wastage in Kg */}
                    <td className="py-1 px-1 border-r border-slate-200">
                      <input
                        type="number"
                        step="any"
                        value={entry.loomWasteKg || ""}
                        onChange={(e) => handleCellChange(index, "loomWasteKg", e.target.value)}
                        onFocus={() => setFocusedCell(rowKey, "loomWasteKg")}
                        onBlur={() => clearFocusedCell(rowKey, "loomWasteKg")}
                        placeholder="0.00"
                        className="w-full px-2 py-1 text-xs text-right font-mono text-slate-700 border border-transparent hover:border-slate-300 focus:border-primary focus:bg-white rounded transition-colors"
                      />
                    </td>
                    {/* Loom Wastage % */}
                    <td className="py-1.5 px-2 border-r border-slate-200 text-right font-mono text-[10px] text-slate-500 bg-slate-50/50">
                      {entry.loomWastePct ? `${entry.loomWastePct.toFixed(2)}%` : "—"}
                    </td>

                    {/* Lam Wastage in Kg */}
                    <td className="py-1 px-1 border-r border-slate-200">
                      <input
                        type="number"
                        step="any"
                        value={entry.lamWasteKg || ""}
                        onChange={(e) => handleCellChange(index, "lamWasteKg", e.target.value)}
                        onFocus={() => setFocusedCell(rowKey, "lamWasteKg")}
                        onBlur={() => clearFocusedCell(rowKey, "lamWasteKg")}
                        placeholder="0.00"
                        className="w-full px-2 py-1 text-xs text-right font-mono text-slate-700 border border-transparent hover:border-slate-300 focus:border-primary focus:bg-white rounded transition-colors"
                      />
                    </td>
                    {/* Lam Wastage % */}
                    <td className="py-1.5 px-2 border-r border-slate-200 text-right font-mono text-[10px] text-slate-500 bg-slate-50/50">
                      {entry.lamWastePct ? `${entry.lamWastePct.toFixed(2)}%` : "—"}
                    </td>

                    {/* Print Wastage in Kg */}
                    <td className="py-1 px-1 border-r border-slate-200">
                      <input
                        type="number"
                        step="any"
                        value={entry.printWasteKg || ""}
                        onChange={(e) => handleCellChange(index, "printWasteKg", e.target.value)}
                        onFocus={() => setFocusedCell(rowKey, "printWasteKg")}
                        onBlur={() => clearFocusedCell(rowKey, "printWasteKg")}
                        placeholder="0.00"
                        className="w-full px-2 py-1 text-xs text-right font-mono text-slate-700 border border-transparent hover:border-slate-300 focus:border-primary focus:bg-white rounded transition-colors"
                      />
                    </td>
                    {/* Print Wastage % */}
                    <td className="py-1.5 px-2 border-r border-slate-200 text-right font-mono text-[10px] text-slate-500 bg-slate-50/50">
                      {entry.printWastePct ? `${entry.printWastePct.toFixed(2)}%` : "—"}
                    </td>

                    {/* Machine Wastage in Kg */}
                    <td className="py-1 px-1 border-r border-slate-200">
                      <input
                        type="number"
                        step="any"
                        value={entry.machineWasteKg || ""}
                        onChange={(e) => handleCellChange(index, "machineWasteKg", e.target.value)}
                        onFocus={() => setFocusedCell(rowKey, "machineWasteKg")}
                        onBlur={() => clearFocusedCell(rowKey, "machineWasteKg")}
                        placeholder="0.00"
                        className="w-full px-2 py-1 text-xs text-right font-mono text-slate-700 border border-transparent hover:border-slate-300 focus:border-primary focus:bg-white rounded transition-colors"
                      />
                    </td>
                    {/* Machine Wastage % */}
                    <td className="py-1.5 px-2 border-r border-slate-200 text-right font-mono text-[10px] text-slate-500 bg-slate-50/50">
                      {entry.machineWastePct ? `${entry.machineWastePct.toFixed(2)}%` : "—"}
                    </td>

                    {/* Cover Patch Wastage in Kg */}
                    <td className="py-1 px-1 border-r border-slate-200 bg-purple-50/15">
                      <input
                        type="number"
                        step="any"
                        value={entry.coverPatchWasteKg || ""}
                        onChange={(e) => handleCellChange(index, "coverPatchWasteKg", e.target.value)}
                        onFocus={() => setFocusedCell(rowKey, "coverPatchWasteKg")}
                        onBlur={() => clearFocusedCell(rowKey, "coverPatchWasteKg")}
                        placeholder="0.00"
                        className="w-full px-2 py-1 text-xs text-right font-mono text-purple-800 border border-transparent hover:border-purple-300 focus:border-purple-500 rounded transition-colors"
                      />
                    </td>
                    {/* Cover Patch Wastage % */}
                    <td className="py-1.5 px-2 border-r border-slate-200 text-right font-mono text-[10px] text-purple-700 bg-purple-50/30">
                      {entry.coverPatchWastePct ? `${entry.coverPatchWastePct.toFixed(2)}%` : "—"}
                    </td>

                    {/* Total Waste (Kg) */}
                    <td className="py-1.5 px-2 border-r border-slate-200 text-right font-mono font-bold text-red-700 bg-red-50/25">
                      {entry.totalWasteKg ? entry.totalWasteKg.toFixed(2) : "0.00"}
                    </td>
                    {/* Total Waste (%) */}
                    <td className="py-1.5 px-2 border-r border-slate-200 text-right font-mono font-bold text-amber-700 bg-amber-50/25">
                      {entry.totalWastePct ? `${entry.totalWastePct.toFixed(2)}%` : "0.00%"}
                    </td>

                    {/* Net Production (Kg) */}
                    <td className="py-1.5 px-2 border-r border-slate-200 text-right font-mono font-bold text-emerald-800 bg-emerald-50/25">
                      {entry.netProductionKg ? entry.netProductionKg.toFixed(1) : "0.0"}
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

            {/* Totals Summary Footer */}
            <tfoot className="bg-slate-100 font-bold border-t-2 border-slate-900 text-slate-900 sticky bottom-0 z-10 text-xs">
              <tr>
                <td colSpan={4} className="py-2.5 px-3 text-right uppercase text-[11px] tracking-wider">
                  TOTALS ({entries.length} ROLLS):
                </td>
                <td className="py-2.5 px-2 text-right font-mono text-teal-800 bg-teal-100/60 font-black text-sm">
                  {totals.totalProductionKg > 0 ? totals.totalProductionKg.toFixed(1) : "—"}
                </td>
                <td className="py-2.5 px-2 text-right font-mono text-slate-700">
                  {totals.totalLoomWasteKg > 0 ? totals.totalLoomWasteKg.toFixed(2) : "—"}
                </td>
                <td className="py-2.5 px-2 text-right font-mono text-slate-500 text-[10px]">
                  {totals.totalLoomWastePct > 0 ? `${totals.totalLoomWastePct.toFixed(2)}%` : "—"}
                </td>
                <td className="py-2.5 px-2 text-right font-mono text-slate-700">
                  {totals.totalLamWasteKg > 0 ? totals.totalLamWasteKg.toFixed(2) : "—"}
                </td>
                <td className="py-2.5 px-2 text-right font-mono text-slate-500 text-[10px]">
                  {totals.totalLamWastePct > 0 ? `${totals.totalLamWastePct.toFixed(2)}%` : "—"}
                </td>
                <td className="py-2.5 px-2 text-right font-mono text-slate-700">
                  {totals.totalPrintWasteKg > 0 ? totals.totalPrintWasteKg.toFixed(2) : "—"}
                </td>
                <td className="py-2.5 px-2 text-right font-mono text-slate-500 text-[10px]">
                  {totals.totalPrintWastePct > 0 ? `${totals.totalPrintWastePct.toFixed(2)}%` : "—"}
                </td>
                <td className="py-2.5 px-2 text-right font-mono text-slate-700">
                  {totals.totalMachineWasteKg > 0 ? totals.totalMachineWasteKg.toFixed(2) : "—"}
                </td>
                <td className="py-2.5 px-2 text-right font-mono text-slate-500 text-[10px]">
                  {totals.totalMachineWastePct > 0 ? `${totals.totalMachineWastePct.toFixed(2)}%` : "—"}
                </td>
                <td className="py-2.5 px-2 text-right font-mono text-purple-800">
                  {totals.totalCoverPatchWasteKg > 0 ? totals.totalCoverPatchWasteKg.toFixed(2) : "—"}
                </td>
                <td className="py-2.5 px-2 text-right font-mono text-purple-700 text-[10px]">
                  {totals.totalCoverPatchWastePct > 0 ? `${totals.totalCoverPatchWastePct.toFixed(2)}%` : "—"}
                </td>
                <td className="py-2.5 px-2 text-right font-mono text-red-800 bg-red-100/60 font-black text-sm">
                  {totals.totalWastageKg > 0 ? totals.totalWastageKg.toFixed(2) : "0.00"}
                </td>
                <td className="py-2.5 px-2 text-right font-mono text-amber-800 bg-amber-100/60 font-black text-sm">
                  {totals.totalWastagePct > 0 ? `${totals.totalWastagePct.toFixed(2)}%` : "0.00%"}
                </td>
                <td className="py-2.5 px-2 text-right font-mono text-emerald-800 bg-emerald-100/60 font-black text-sm">
                  {totals.totalNetProductionKg > 0 ? totals.totalNetProductionKg.toFixed(1) : "—"}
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
        <div className="bg-white border border-slate-200 rounded-xl p-3 shadow-2xs flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            {!isReadOnly && (
              <button
                type="button"
                onClick={handleAddRow}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-primary text-white text-xs font-bold shadow-xs active:scale-95 transition-all"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Row</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {!isReadOnly && linkedProductionEntries.length > 0 && (
              <button
                type="button"
                onClick={handleImportFromProduction}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-primary/30 bg-primary/10 text-primary text-xs font-bold"
              >
                <ArrowDownToLine className="w-3.5 h-3.5" />
                <span>Sync ({linkedProductionEntries.length})</span>
              </button>
            )}
            <span className="text-xs font-bold font-mono text-rose-700 bg-rose-50 px-2.5 py-1 rounded-full border border-rose-200">
              {totals.totalWastagePct.toFixed(2)}% Waste
            </span>
          </div>
        </div>

        {/* Mobile Cards List */}
        <fieldset disabled={isReadOnly} className="space-y-3 border-0 p-0 m-0 min-w-0 block">
          {entries.length === 0 ? (
            <div className="bg-white rounded-xl border border-dashed border-slate-300 p-8 text-center text-slate-400 text-xs">
              No wastage entries recorded. Tap &quot;Add Row&quot; or &quot;Sync&quot; from daily report.
            </div>
          ) : (
            entries.map((entry, index) => {
              const rowKey = getConvertexWastageRowKey(entry, index);
              return (
                <div
                  key={index}
                  className="bg-white border border-slate-200/90 rounded-xl shadow-2xs overflow-hidden"
                >
                  {/* Card Header Strip */}
                  <div className="bg-slate-50/90 px-3.5 py-2.5 border-b border-slate-100 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="h-5 w-5 rounded-md bg-slate-900 text-white font-bold text-[10px] flex items-center justify-center">
                        {entry.sequence}
                      </span>
                      <span className="text-xs font-mono font-bold text-slate-900">
                        {entry.rollNumber ? entry.rollNumber : `Roll ${index + 1}`}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-xs font-black font-mono px-2 py-0.5 rounded-md border ${
                          entry.totalWastePct <= 1.5
                            ? "text-emerald-800 bg-emerald-50 border-emerald-200"
                            : entry.totalWastePct <= 3.0
                            ? "text-amber-800 bg-amber-50 border-amber-200"
                            : "text-rose-800 bg-rose-50 border-rose-200"
                        }`}
                      >
                        {entry.totalWastePct.toFixed(2)}% Scrap
                      </span>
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
                    {/* Roll No -> Quality -> Company Name */}
                    <div className="space-y-2">
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                          Roll Number
                        </label>
                        <ConversionRollSelector
                          value={entry.rollNumber || ""}
                          availableRolls={availableRolls}
                          alreadySelectedRollNumbers={entries
                            .map((e) => (e.rollNumber || "").trim())
                            .filter(Boolean)}
                          onChange={(rn, selectedRoll) =>
                            handleSelectRoll(index, rn, selectedRoll)
                          }
                          disabled={isReadOnly}
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Quality
                        </label>
                        <UniversalQualityInput
                          value={entry.quality}
                          onChange={(newVal) => handleCellChange(index, "quality", newVal)}
                          onFocus={() => setFocusedCell(rowKey, "quality")}
                          onBlur={() => clearFocusedCell(rowKey, "quality")}
                          placeholder="Select quality..."
                          compact={false}
                          inputClassName="h-9 text-xs font-semibold"
                        />
                      </div>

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
                          placeholder="Company..."
                          className="w-full h-8 px-2.5 text-xs font-medium border border-slate-200 rounded-md focus:ring-1 focus:ring-primary"
                        />
                      </div>
                    </div>

                    {/* Production Weights: Input Wt vs Finished Wt */}
                    <div className="grid grid-cols-2 gap-2">
                      <div className="bg-teal-50/50 p-2.5 rounded-lg border border-teal-200">
                        <label className="block text-[10px] font-bold text-teal-800 uppercase mb-0.5">
                          Production Input (Kg)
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
                      <div className="bg-emerald-50/50 p-2.5 rounded-lg border border-emerald-200 flex flex-col justify-between">
                        <span className="text-[10px] font-bold text-emerald-800 uppercase block">
                          Net Output (Kg)
                        </span>
                        <span className="font-mono font-black text-base text-emerald-900">
                          {entry.netProductionKg ? entry.netProductionKg.toFixed(1) : "0.0"}{" "}
                          <span className="text-[10px] font-normal text-slate-500">kg</span>
                        </span>
                      </div>
                    </div>

                    {/* Breakdown Wastage Inputs */}
                    <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-100 space-y-2">
                      <span className="text-[10px] font-bold uppercase text-slate-600 tracking-wider block">
                        Wastage Breakdown Categories (Kg)
                      </span>

                      <div className="grid grid-cols-2 gap-2">
                        {/* Loom Waste */}
                        <div className="bg-white p-2 rounded border border-slate-200">
                          <div className="flex items-center justify-between text-[10px] text-slate-500 mb-0.5">
                            <span>Loom Waste</span>
                            <span className="font-mono text-slate-400">{entry.loomWastePct.toFixed(2)}%</span>
                          </div>
                          <input
                            type="number"
                            step="any"
                            value={entry.loomWasteKg || ""}
                            onChange={(e) => handleCellChange(index, "loomWasteKg", e.target.value)}
                            onFocus={() => setFocusedCell(rowKey, "loomWasteKg")}
                            onBlur={() => clearFocusedCell(rowKey, "loomWasteKg")}
                            placeholder="0.00"
                            className="w-full h-7 text-xs font-mono font-bold text-slate-800 border-0 p-0 focus:ring-0"
                          />
                        </div>

                        {/* Lam Waste */}
                        <div className="bg-white p-2 rounded border border-slate-200">
                          <div className="flex items-center justify-between text-[10px] text-slate-500 mb-0.5">
                            <span>Lam Waste</span>
                            <span className="font-mono text-slate-400">{entry.lamWastePct.toFixed(2)}%</span>
                          </div>
                          <input
                            type="number"
                            step="any"
                            value={entry.lamWasteKg || ""}
                            onChange={(e) => handleCellChange(index, "lamWasteKg", e.target.value)}
                            onFocus={() => setFocusedCell(rowKey, "lamWasteKg")}
                            onBlur={() => clearFocusedCell(rowKey, "lamWasteKg")}
                            placeholder="0.00"
                            className="w-full h-7 text-xs font-mono font-bold text-slate-800 border-0 p-0 focus:ring-0"
                          />
                        </div>

                        {/* Print Waste */}
                        <div className="bg-white p-2 rounded border border-slate-200">
                          <div className="flex items-center justify-between text-[10px] text-slate-500 mb-0.5">
                            <span>Print Waste</span>
                            <span className="font-mono text-slate-400">{entry.printWastePct.toFixed(2)}%</span>
                          </div>
                          <input
                            type="number"
                            step="any"
                            value={entry.printWasteKg || ""}
                            onChange={(e) => handleCellChange(index, "printWasteKg", e.target.value)}
                            onFocus={() => setFocusedCell(rowKey, "printWasteKg")}
                            onBlur={() => clearFocusedCell(rowKey, "printWasteKg")}
                            placeholder="0.00"
                            className="w-full h-7 text-xs font-mono font-bold text-slate-800 border-0 p-0 focus:ring-0"
                          />
                        </div>

                        {/* Machine Waste */}
                        <div className="bg-white p-2 rounded border border-slate-200">
                          <div className="flex items-center justify-between text-[10px] text-slate-500 mb-0.5">
                            <span>Machine Waste</span>
                            <span className="font-mono text-slate-400">{entry.machineWastePct.toFixed(2)}%</span>
                          </div>
                          <input
                            type="number"
                            step="any"
                            value={entry.machineWasteKg || ""}
                            onChange={(e) => handleCellChange(index, "machineWasteKg", e.target.value)}
                            onFocus={() => setFocusedCell(rowKey, "machineWasteKg")}
                            onBlur={() => clearFocusedCell(rowKey, "machineWasteKg")}
                            placeholder="0.00"
                            className="w-full h-7 text-xs font-mono font-bold text-slate-800 border-0 p-0 focus:ring-0"
                          />
                        </div>
                      </div>

                      {/* Cover Patch Wastage */}
                      <div className="bg-purple-50/40 p-2 rounded border border-purple-200">
                        <div className="flex items-center justify-between text-[10px] text-purple-700 mb-0.5">
                          <span className="font-bold">Cover Patch Waste</span>
                          <span className="font-mono">{entry.coverPatchWastePct.toFixed(2)}%</span>
                        </div>
                        <input
                          type="number"
                          step="any"
                          value={entry.coverPatchWasteKg || ""}
                          onChange={(e) => handleCellChange(index, "coverPatchWasteKg", e.target.value)}
                          onFocus={() => setFocusedCell(rowKey, "coverPatchWasteKg")}
                          onBlur={() => clearFocusedCell(rowKey, "coverPatchWasteKg")}
                          placeholder="0.00"
                          className="w-full h-7 text-xs font-mono font-bold text-purple-900 bg-transparent border-0 p-0 focus:ring-0"
                        />
                      </div>
                    </div>

                    {/* Total Roll Scrap Summary Strip */}
                    <div className="p-2 rounded-lg bg-rose-50/50 border border-rose-200 flex items-center justify-between">
                      <span className="text-[11px] font-bold text-rose-800">Roll Total Wastage:</span>
                      <span className="text-sm font-black font-mono text-rose-900">
                        {entry.totalWasteKg ? entry.totalWasteKg.toFixed(2) : "0.00"} kg{" "}
                        <span className="text-xs text-rose-600 font-semibold">
                          ({entry.totalWastePct ? entry.totalWastePct.toFixed(2) : "0.00"}%)
                        </span>
                      </span>
                    </div>

                    {/* Remarks Input */}
                    <div>
                      <input
                        type="text"
                        value={entry.remarks || ""}
                        onChange={(e) => handleCellChange(index, "remarks", e.target.value)}
                        onFocus={() => setFocusedCell(rowKey, "remarks")}
                        onBlur={() => clearFocusedCell(rowKey, "remarks")}
                        placeholder="Scrap rationale or defect notes..."
                        className="w-full h-8 px-2.5 text-xs border border-slate-200 rounded-md focus:ring-1 focus:ring-primary"
                      />
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </fieldset>

        {/* Mobile Sticky Action Bar */}
        <div className="sticky bottom-3 z-20 bg-slate-900 text-white rounded-2xl p-3 shadow-xl border border-slate-800 flex items-center justify-between gap-3">
          <div className="leading-tight">
            <span className="text-[10px] uppercase font-bold text-slate-400 block">Total Shift Scrap</span>
            <div className="flex items-center gap-2">
              <span className="text-base font-black font-mono text-rose-400">
                {totals.totalWastageKg.toFixed(1)} <span className="text-xs font-normal">kg</span>
              </span>
              <span className="text-xs text-amber-300 font-bold font-mono">
                ({totals.totalWastagePct.toFixed(2)}%)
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
                className="h-9 px-4 rounded-xl bg-slate-100 hover:bg-white text-slate-900 text-xs font-bold shadow-xs flex items-center gap-1.5"
              >
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileCheck className="h-3.5 w-3.5" />}
                <span>Submit</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Remarks */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs">
        <label className="block text-xs font-semibold uppercase text-slate-600 mb-2">
          Wastage Remarks & Observations
        </label>
        <textarea
          rows={2}
          disabled={isReadOnly}
          value={remarks}
          onChange={(e) => {
            setRemarks(e.target.value);
            markDirtyAndTriggerAutoSave();
          }}
          placeholder="Record scrap causes, quality defects, machine breakdown waste notes..."
          className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:ring-2 focus:ring-primary/20 focus:border-primary resize-none disabled:bg-slate-50"
        />
      </div>

      {/* Print Modal */}
      {isPrintModalOpen && (
        <ConvertexWastagePrintModal
          open={isPrintModalOpen}
          onOpenChange={setIsPrintModalOpen}
          data={reportDataForPrint}
        />
      )}
    </div>
  );
}
