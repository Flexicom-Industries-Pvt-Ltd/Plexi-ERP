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
  FileCheck,
  ArrowDownToLine,
} from "lucide-react";
import {
  ValvomaticWastageEntryItem,
  ValvomaticWastageReportData,
  calculateValvomaticWastageRow,
  computeValvomaticWastageTotals,
} from "@/lib/valvomatic/valvomatic-types";
import {
  FocusedValvomaticWastageCell,
  getValvomaticWastageRowKey,
  reconcileServerValvomaticWastageEntries,
  serializeValvomaticWastagePayload,
} from "@/lib/valvomatic/valvomatic-wastage-google-docs-sync";
import dynamic from "next/dynamic";
import { exportValvomaticWastageReportExcel } from "@/lib/valvomatic/valvomatic-export";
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

const ValvomaticWastagePrintModal = dynamic(
  () => import("./ValvomaticWastagePrintModal").then((m) => m.ValvomaticWastagePrintModal),
  { ssr: false }
);

function createEmptyWastageRow(sequence: number): ValvomaticWastageEntryItem {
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

export function ValvomaticWastageClient() {
  const { canWrite, canDelete } = useModulePermissions(["VALVOMATIC", "PRODUCTION"]);
  const [date, setDate] = useState<string>(() => format(new Date(), "yyyy-MM-dd"));
  const [shiftName, setShiftName] = useState<string>("Day Shift");
  const [machineNo, setMachineNo] = useState<string>("Valvomatic-1");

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

  const [entries, setEntries] = useState<ValvomaticWastageEntryItem[]>(() => [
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
        `/api/production/valvomatic/available-rolls?limit=400&search=${encodeURIComponent(query)}`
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
  const activeFocusedCellRef = useRef<FocusedValvomaticWastageCell | null>(null);
  const deletedEntryIdsRef = useRef<Set<string>>(new Set());

  const [, setFocusedCellState] = useState<FocusedValvomaticWastageCell | null>(null);

  const setFocusedCell = useCallback((rowKey: string, field: keyof ValvomaticWastageEntryItem) => {
    const next = { rowKey, field };
    activeFocusedCellRef.current = next;
    setFocusedCellState(next);
  }, []);

  const clearFocusedCell = useCallback((rowKey: string, field: keyof ValvomaticWastageEntryItem) => {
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

  const operatorNameRef = useRef(operatorName);
  operatorNameRef.current = operatorName;
  const supervisorNameRef = useRef(supervisorName);
  supervisorNameRef.current = supervisorName;

  // Handle escape fullscreen
  useEffect(() => {
    if (!isFullscreen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsFullscreen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isFullscreen]);

  // Check if row has data
  const hasRowData = useCallback((e: ValvomaticWastageEntryItem) => {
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

      const serializedSnapshot = serializeValvomaticWastagePayload(current, filledEntries);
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
        status: current.status || "DRAFT",
        remarks: current.remarks.trim() || undefined,
        clientId: realtimeClientIdRef.current,
        deletedEntryIds: Array.from(deletedEntryIdsRef.current),
        ...computeValvomaticWastageTotals(current.entries),
        entries: filledEntries.map((e, idx) => ({ ...e, sequence: idx + 1 })),
      });

      const res = await fetch("/api/production/valvomatic/wastage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: bodyStr,
        keepalive: keepalive && bodyStr.length <= 60000,
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json?.error || "Failed to save Valvomatic wastage report");
      }

      lastSavedPayloadRef.current = serializedSnapshot;
      hasUnsavedLocalEditsRef.current = false;
      deletedEntryIdsRef.current.clear();

      if (Array.isArray(json.report?.entries)) {
        const returnedEntries: ValvomaticWastageEntryItem[] = json.report.entries.map((e: any, idx: number) =>
          calculateValvomaticWastageRow({ ...e, sequence: idx + 1 })
        );
        setEntries((prev) => {
          const reconciled = reconcileServerValvomaticWastageEntries({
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

  // Fetch report data (never re-triggered by operator/supervisor edits)
  const fetchWastageData = useCallback(async (silent: boolean = false) => {
    const reqScope = `${date}|${shiftName}|${machineNo}`;
    const reqId = !silent ? ++fetchSeqRef.current : fetchSeqRef.current;
    if (!silent) {
      setLoading(true);
      autoSaveResetRef.current?.(null);
    }

    try {
      const res = await fetch(
        `/api/production/valvomatic/wastage?date=${date}&shiftName=${encodeURIComponent(
          shiftName
        )}&machineNo=${encodeURIComponent(machineNo)}&_t=${Date.now()}`,
        { cache: "no-store" }
      );
      const json = await res.json();
      if (reqScope !== scopeKeyRef.current || (!silent && reqId !== fetchSeqRef.current)) return;

      if (json.success) {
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

        if (json.report) {
          const rep = json.report;
          const reportLocked = rep.status === "APPROVED";
          if (!hasUnsavedLocalEditsRef.current) {
            setStatus(rep.status || "DRAFT");
            if (rep.operatorName) setOperatorName(rep.operatorName);
            if (rep.supervisorName) setSupervisorName(rep.supervisorName);
            setRemarks(rep.remarks || "");
          }

          const incomingEntries: ValvomaticWastageEntryItem[] =
            Array.isArray(rep.entries) && rep.entries.length > 0
              ? rep.entries.map((e: any, idx: number) =>
                  calculateValvomaticWastageRow({
                    ...e,
                    sequence: idx + 1,
                  })
                )
              : [];

          let syncedChanged = false;
          setEntries((prev) => {
            const reconciled = reconcileServerValvomaticWastageEntries({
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
                calculateRow: calculateValvomaticWastageRow,
                deletedEntryKeys: deletedEntryIdsRef.current,
              });
              finalEntries = merged.entries;
              syncedChanged = merged.changed;
            }

            while (finalEntries.length < 5) {
              finalEntries.push(createEmptyWastageRow(finalEntries.length + 1));
            }
            if (!hasUnsavedLocalEditsRef.current) {
              lastSavedPayloadRef.current = serializeValvomaticWastagePayload(rep, incomingEntries);
            }
            return finalEntries;
          });

          if (syncedChanged && canWriteRef.current && !reportLocked) {
            hasUnsavedLocalEditsRef.current = true;
            autoSaveMarkDirtyRef.current?.();
          } else if (!hasUnsavedLocalEditsRef.current && rep.updatedAt) {
            autoSaveResetRef.current?.(new Date(rep.updatedAt));
          }
        } else {
          // No report yet
          if (!hasUnsavedLocalEditsRef.current) {
            setStatus("DRAFT");
            setRemarks("");
            if (linkedRows.length > 0) {
              const merged = mergeLinkedProductionWithWastageEntries({
                existingEntries: [],
                linkedProductionEntries: linkedRows,
                calculateRow: calculateValvomaticWastageRow,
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
        }
      }
    } catch (err: any) {
      if (!silent && reqId === fetchSeqRef.current) {
        toast.error(err.message || "Failed to load Valvomatic wastage report");
      }
    } finally {
      if (!silent && reqId === fetchSeqRef.current) setLoading(false);
    }
  }, [date, shiftName, machineNo]);

  useEffect(() => {
    fetchWastageData(false);
  }, [fetchWastageData]);

  const realtime = useProductionRealtime({
    module: "valvomatic",
    sheet: "wastage",
    date,
    shift: shiftName,
    onSync: (event?: { clientId?: string | null }) => {
      // Echo suppression: Ignore notifications originating from this client session
      if (event?.clientId && event.clientId === realtimeClientIdRef.current) return;
      if (Date.now() - lastUserEditTimeRef.current < 2500 && activeFocusedCellRef.current) return;
      fetchWastageData(true);
    },
  });

  // Also refresh automatically when Daily Production saves rolls for this date/shift
  useProductionRealtime({
    module: "valvomatic",
    sheet: "daily-report",
    date,
    shift: shiftName,
    onSync: () => {
      if (Date.now() - lastUserEditTimeRef.current < 2500 && activeFocusedCellRef.current) return;
      fetchWastageData(true);
    },
  });

  realtimeClientIdRef.current = realtime.clientId;
  broadcastSyncRef.current = realtime.broadcastSync;
  markLocalEditRef.current = realtime.markLocalEdit;

  // Catch-up upon tab wake-up (e.g., user returns after lock or tab switch)
  useEffect(() => {
    const handleVisibilityCatchup = () => {
      if (document.visibilityState === "visible") {
        fetchWastageData(true);
      }
    };
    const handleFocusCatchup = () => {
      fetchWastageData(true);
    };

    document.addEventListener("visibilitychange", handleVisibilityCatchup);
    window.addEventListener("focus", handleFocusCatchup);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityCatchup);
      window.removeEventListener("focus", handleFocusCatchup);
    };
  }, [fetchWastageData]);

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

      try {
        const payload = {
          date: current.date,
          shiftName: current.shiftName,
          machineNo: current.machineNo,
          operatorName: current.operatorName.trim() || undefined,
          supervisorName: current.supervisorName.trim() || undefined,
          status: targetStatus,
          remarks: current.remarks.trim() || undefined,
          clientId: realtimeClientIdRef.current,
          deletedEntryIds: Array.from(deletedEntryIdsRef.current),
          ...computeValvomaticWastageTotals(current.entries),
          entries: filledEntries.map((e, idx) => ({ ...e, sequence: idx + 1 })),
        };

        const res = await fetch("/api/production/valvomatic/wastage", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });

        const json = await res.json();
        if (!res.ok || !json.success) {
          throw new Error(json?.error || "Failed to save Valvomatic wastage report");
        }

        lastSavedPayloadRef.current = serializeValvomaticWastagePayload(
          { ...current, status: targetStatus },
          filledEntries
        );
        hasUnsavedLocalEditsRef.current = false;
        deletedEntryIdsRef.current.clear();
        setStatus(targetStatus);
        autoSave.reset(new Date());

        if (Array.isArray(json.report?.entries)) {
          const returnedEntries: ValvomaticWastageEntryItem[] = json.report.entries.map((e: any, idx: number) =>
            calculateValvomaticWastageRow({ ...e, sequence: idx + 1 })
          );
          setEntries((prev) => {
            const reconciled = reconcileServerValvomaticWastageEntries({
              localEntries: prev,
              incomingEntries: returnedEntries,
              focusedCell: activeFocusedCellRef.current,
              hasUnsavedLocalEdits: false,
              deletedEntryIds: deletedEntryIdsRef.current,
            });
            while (reconciled.length < 5) {
              reconciled.push(createEmptyWastageRow(reconciled.length + 1));
            }
            return reconciled;
          });
        }

        broadcastSyncRef.current?.({
          action: "SUBMIT",
          date: current.date,
          shift: current.shiftName,
        });

        toast.success("Valvomatic wastage report submitted successfully!");
      } catch (err: any) {
        console.error("Valvomatic wastage save error:", err);
        toast.error(err.message || "Failed to save Valvomatic wastage report");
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

  // Non-destructive sync from Daily Production (preserves entered scrap weights)
  const handleSyncFromDailyProduction = useCallback(() => {
    if (!linkedProductionEntries || linkedProductionEntries.length === 0) {
      toast.error("No daily production rolls found for this Date, Shift, and Machine.");
      return;
    }

    const merged = mergeLinkedProductionWithWastageEntries({
      existingEntries: latestDataRef.current.entries,
      linkedProductionEntries,
      calculateRow: calculateValvomaticWastageRow,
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
          next[index] = calculateValvomaticWastageRow({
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

        next[index] = calculateValvomaticWastageRow({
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

  // Cell edit
  const handleCellChange = useCallback(
    (
      index: number,
      field: keyof ValvomaticWastageEntryItem,
      value: any
    ) => {
      setEntries((prev) => {
        const next = [...prev];
        const updatedRow = { ...next[index], [field]: value };
        next[index] = calculateValvomaticWastageRow(updatedRow);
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

  // Delete row
  const handleDeleteRow = useCallback(
    (index: number) => {
      setEntries((prev) => {
        const target = prev[index];
        if (target?.id) {
          deletedEntryIdsRef.current.add(target.id);
        }
        if (target?.rollNumber?.trim()) {
          deletedEntryIdsRef.current.add(target.rollNumber.trim().toUpperCase());
        }
        const filtered = prev.filter((_, i) => i !== index);
        if (filtered.length === 0) {
          return [createEmptyWastageRow(1)];
        }
        return filtered.map((row, i) => ({ ...row, sequence: i + 1 }));
      });
      markDirtyAndTriggerAutoSave();
    },
    [markDirtyAndTriggerAutoSave]
  );

  // Totals
  const totals = useMemo(() => computeValvomaticWastageTotals(entries), [entries]);

  // Current full report data for print and export
  const currentReportData: ValvomaticWastageReportData = useMemo(() => {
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
    <div className="space-y-4 pb-16 max-w-[100vw] overflow-x-hidden">
      {/* Header Panel */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-amber-700">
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
            </div>
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
              Valvomatic Wastage Report
            </h1>
          </div>

          {/* Sync Status + Action Buttons */}
          <div className="flex flex-col items-start lg:items-end gap-2 shrink-0">
            <div className="flex flex-wrap items-center gap-2">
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
                savedPrefix="All changes saved"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => fetchWastageData(false)}
                disabled={loading}
                className="p-2 border border-slate-300 bg-white hover:bg-slate-50 rounded-lg text-slate-600 transition-colors shadow-2xs disabled:opacity-50"
                title="Refresh Wastage Data"
              >
                <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin text-primary" : ""}`} />
              </button>

              {!isReadOnly && linkedProductionEntries.length > 0 && (
                <button
                  onClick={handleSyncFromDailyProduction}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-300 transition-colors shadow-2xs"
                  title="Populate roll numbers and production weights from saved daily report"
                >
                  <ArrowDownToLine className="h-3.5 w-3.5 text-sky-600" />
                  <span>Sync Rolls ({linkedProductionEntries.length})</span>
                </button>
              )}

              <button
                onClick={() => exportValvomaticWastageReportExcel(currentReportData)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 transition-colors shadow-2xs"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
                Download Excel
              </button>

              <button
                onClick={() => setIsPrintModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 transition-colors shadow-2xs"
              >
                <Printer className="h-3.5 w-3.5 text-slate-600" />
                Print Report
              </button>

              {!isReadOnly && (
                <button
                  onClick={() => executeSave("SUBMITTED")}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 hover:bg-slate-800 text-white transition-colors shadow-xs disabled:opacity-50"
                >
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileCheck className="h-3.5 w-3.5" />}
                  Submit Wastage
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Filter Toolbar */}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-3 mt-4 pt-4 border-t border-slate-200">
          <div>
            <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">Date</label>
            <input
              type="date"
              value={date}
              onChange={(e) => {
                const nextDate = e.target.value;
                if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) return;
                resetLocalScopeBeforeSwitch();
                setDate(nextDate);
              }}
              className="w-full text-xs px-2.5 py-1.5 border border-slate-300 rounded-lg focus:outline-hidden focus:ring-1 focus:ring-primary"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">Shift</label>
            <UniversalShiftSelector
              value={shiftName}
              onChange={(val) => {
                resetLocalScopeBeforeSwitch();
                setShiftName(val);
              }}
              mode="byName"
              showIcon={false}
              selectClassName="px-2.5 py-1.5 border-slate-300"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">Machine</label>
            <select
              value={machineNo}
              onChange={(e) => {
                resetLocalScopeBeforeSwitch();
                setMachineNo(e.target.value);
              }}
              className="w-full text-xs px-2.5 py-1.5 border border-slate-300 rounded-lg focus:outline-hidden focus:ring-1 focus:ring-primary bg-white"
            >
              <option value="Valvomatic-1">Valvomatic-1</option>
              <option value="Valvomatic-2">Valvomatic-2</option>
              <option value="Valvomatic-3">Valvomatic-3</option>
              <option value="Valvomatic-4">Valvomatic-4</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">Operator</label>
            <UniversalPersonnelInput
              type="operator"
              section="VALVOMATIC"
              value={operatorName}
              disabled={isReadOnly}
              onChange={(val) => {
                setOperatorName(val);
                markDirtyAndTriggerAutoSave();
              }}
              placeholder="Select operator..."
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">Supervisor</label>
            <UniversalPersonnelInput
              type="supervisor"
              section="VALVOMATIC"
              value={supervisorName}
              disabled={isReadOnly}
              onChange={(val) => {
                setSupervisorName(val);
                markDirtyAndTriggerAutoSave();
              }}
              placeholder="Select supervisor..."
            />
          </div>
        </div>
      </div>

      {/* Aggregate KPI Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-8 gap-2.5">
        <div className="bg-white border border-slate-200 rounded-xl p-2.5 shadow-2xs text-center">
          <div className="text-[10px] uppercase font-bold text-slate-500">Gross Prod</div>
          <div className="text-base font-black text-slate-900 font-mono mt-0.5">
            {totals.totalProductionKg.toFixed(1)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-2.5 shadow-2xs text-center">
          <div className="text-[10px] uppercase font-bold text-slate-500">Loom Waste</div>
          <div className="text-sm font-black text-slate-800 font-mono mt-0.5">
            {totals.totalLoomWasteKg.toFixed(1)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-2.5 shadow-2xs text-center">
          <div className="text-[10px] uppercase font-bold text-slate-500">Lam Waste</div>
          <div className="text-sm font-black text-slate-800 font-mono mt-0.5">
            {totals.totalLamWasteKg.toFixed(1)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-2.5 shadow-2xs text-center">
          <div className="text-[10px] uppercase font-bold text-slate-500">Print Waste</div>
          <div className="text-sm font-black text-slate-800 font-mono mt-0.5">
            {totals.totalPrintWasteKg.toFixed(1)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-2.5 shadow-2xs text-center">
          <div className="text-[10px] uppercase font-bold text-slate-500">Mach Waste</div>
          <div className="text-sm font-black text-slate-800 font-mono mt-0.5">
            {totals.totalMachineWasteKg.toFixed(1)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-2.5 shadow-2xs text-center">
          <div className="text-[10px] uppercase font-bold text-slate-500">Cover Waste</div>
          <div className="text-sm font-black text-indigo-700 font-mono mt-0.5">
            {totals.totalCoverPatchWasteKg.toFixed(1)}
          </div>
        </div>
        <div className="bg-rose-50/80 border border-rose-200 rounded-xl p-2.5 shadow-2xs text-center">
          <div className="text-[10px] uppercase font-bold text-rose-800">Total Waste</div>
          <div className="text-base font-black text-rose-700 font-mono mt-0.5">
            {totals.totalWastageKg.toFixed(1)}
          </div>
        </div>
        <div className="bg-emerald-50/80 border border-emerald-200 rounded-xl p-2.5 shadow-2xs text-center">
          <div className="text-[10px] uppercase font-bold text-emerald-800">Net Prod (Kg)</div>
          <div className="text-base font-black text-emerald-700 font-mono mt-0.5">
            {totals.totalNetProductionKg.toFixed(1)}
          </div>
        </div>
      </div>

      {/* Main Wastage Table Card */}
      <div
        className={`hidden md:block bg-white border border-slate-200 shadow-xs overflow-hidden ${
          isFullscreen
            ? "fixed inset-0 z-50 p-4 flex flex-col rounded-none border-0"
            : "rounded-xl"
        }`}
      >
        <div className="p-3 bg-slate-50/80 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setIsFullscreen((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 transition-colors shadow-2xs"
              title={isFullscreen ? "Collapse Sheet (Esc)" : "Expand Sheet"}
            >
              {isFullscreen ? (
                <>
                  <Minimize2 className="h-3.5 w-3.5 text-slate-600" />
                  <span>Collapse Sheet</span>
                </>
              ) : (
                <>
                  <Maximize2 className="h-3.5 w-3.5 text-slate-600" />
                  <span>Expand Sheet</span>
                </>
              )}
            </button>

            {!isReadOnly && (
              <button
                onClick={handleAddRow}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 transition-colors shadow-2xs"
              >
                <Plus className="h-3.5 w-3.5 text-primary" />
                Add Row
              </button>
            )}
          </div>

          <span className="text-[11px] font-semibold text-slate-500">
            {entries.length} rolls
          </span>
        </div>

        {/* Scrollable Table Grid */}
        <div
          ref={tableContainerRef}
          className={`overflow-x-auto relative ${isFullscreen ? "flex-1 overflow-y-auto" : "max-h-[620px]"}`}
        >
          <fieldset disabled={isReadOnly} className="border-0 p-0 m-0 min-w-0 block">
          <table className="w-full border-collapse text-left text-xs whitespace-nowrap min-w-[1400px]">
            <thead className="bg-slate-900 text-white text-[11px] uppercase font-bold tracking-wider sticky top-0 z-10 border-b border-slate-700 shadow-2xs">
              <tr>
                <th rowSpan={2} className="p-2 border-r border-slate-700 text-center w-12">Sl. No.</th>
                <th rowSpan={2} className="p-2 border-r border-slate-700 min-w-[185px] font-bold">
                  Roll No.
                </th>
                <th rowSpan={2} className="p-2 border-r border-slate-700 min-w-[190px] text-amber-300 font-bold">
                  Quality Name
                </th>
                <th rowSpan={2} className="p-2 border-r border-slate-700 min-w-[170px] font-bold">
                  Company Name
                </th>
                <th rowSpan={2} className="p-2 border-r border-slate-700 min-w-[110px] text-right text-teal-300 font-bold">
                  Gross Prod (Kg)
                </th>
                <th colSpan={2} className="p-1 border-b border-r border-slate-700 text-center">Loom Waste</th>
                <th colSpan={2} className="p-1 border-b border-r border-slate-700 text-center">Lam Waste</th>
                <th colSpan={2} className="p-1 border-b border-r border-slate-700 text-center">Print Waste</th>
                <th colSpan={2} className="p-1 border-b border-r border-slate-700 text-center">Machine Waste</th>
                <th colSpan={2} className="p-1 border-b border-r border-slate-700 text-center">Cover Patch Waste</th>
                <th colSpan={2} className="p-1 border-b border-r border-slate-700 text-center bg-rose-950/60 text-rose-200 font-bold">
                  Total Wastage
                </th>
                <th rowSpan={2} className="p-2 border-r border-slate-700 min-w-[120px] text-right bg-emerald-950/60 text-emerald-200 font-bold">
                  Net Prod (Kg)
                </th>
                <th rowSpan={2} className="p-2 border-r border-slate-700 min-w-[140px]">Remarks</th>
                <th rowSpan={2} className="p-2 text-center w-10">Action</th>
              </tr>
              <tr className="text-[10px] text-slate-300 bg-slate-800">
                <th className="p-1 border-r border-slate-700 text-right min-w-[65px]">Kg</th>
                <th className="p-1 border-r border-slate-700 text-right min-w-[55px] text-[9px] text-slate-400">%</th>
                <th className="p-1 border-r border-slate-700 text-right min-w-[65px]">Kg</th>
                <th className="p-1 border-r border-slate-700 text-right min-w-[55px] text-[9px] text-slate-400">%</th>
                <th className="p-1 border-r border-slate-700 text-right min-w-[65px]">Kg</th>
                <th className="p-1 border-r border-slate-700 text-right min-w-[55px] text-[9px] text-slate-400">%</th>
                <th className="p-1 border-r border-slate-700 text-right min-w-[65px]">Kg</th>
                <th className="p-1 border-r border-slate-700 text-right min-w-[55px] text-[9px] text-slate-400">%</th>
                <th className="p-1 border-r border-slate-700 text-right min-w-[65px]">Kg</th>
                <th className="p-1 border-r border-slate-700 text-right min-w-[55px] text-[9px] text-slate-400">%</th>
                <th className="p-1 border-r border-slate-700 text-right min-w-[70px] bg-rose-950/40 text-rose-200 font-bold">Kg</th>
                <th className="p-1 border-r border-slate-700 text-right min-w-[60px] bg-rose-950/40 text-rose-300 text-[9px]">%</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 bg-white">
              {loading ? (
                <tr>
                  <td colSpan={20} className="p-12 text-center text-slate-400">
                    <Loader2 className="h-6 w-6 animate-spin mx-auto mb-2 text-primary" />
                    Loading wastage data...
                  </td>
                </tr>
              ) : (
                entries.map((entry, index) => {
                  const rowKey = getValvomaticWastageRowKey(entry, index);
                  return (
                    <tr key={index} className="hover:bg-slate-50/80 transition-colors group">
                      <td className="p-1 border-r border-slate-200 text-center font-bold text-slate-500 bg-slate-50/50">
                        {index + 1}
                      </td>

                      {/* Roll No */}
                      <td className="p-1 border-r border-slate-200 min-w-[185px]">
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
                      <td className="p-1 border-r border-slate-200 bg-amber-50/40 min-w-[190px]">
                        <UniversalQualityInput
                          value={entry.quality || ""}
                          onChange={(newVal) => handleCellChange(index, "quality", newVal)}
                          onFocus={() => setFocusedCell(rowKey, "quality")}
                          onBlur={() => clearFocusedCell(rowKey, "quality")}
                          placeholder="— Quality —"
                          compact={true}
                          inputClassName="h-7 text-xs font-bold text-slate-900 border-amber-300"
                        />
                      </td>

                      {/* Company Name */}
                      <td className="p-1 border-r border-slate-200 min-w-[170px]">
                        <input
                          type="text"
                          value={entry.companyName || ""}
                          onChange={(e) => handleCellChange(index, "companyName", e.target.value)}
                          onFocus={() => setFocusedCell(rowKey, "companyName")}
                          onBlur={() => clearFocusedCell(rowKey, "companyName")}
                          placeholder="Company..."
                          className="w-full px-2 py-1 text-xs font-medium text-slate-700 border border-transparent hover:border-slate-300 focus:border-primary rounded focus:outline-hidden bg-transparent"
                        />
                      </td>

                      {/* Production (Kg) */}
                      <td className="p-1 border-r border-slate-200 bg-teal-50/50">
                        <input
                          type="number"
                          min="0"
                          step="0.1"
                          value={entry.productionKg || ""}
                          onChange={(e) =>
                            handleCellChange(index, "productionKg", parseFloat(e.target.value) || 0)
                          }
                          onFocus={() => setFocusedCell(rowKey, "productionKg")}
                          onBlur={() => clearFocusedCell(rowKey, "productionKg")}
                          placeholder="0.0"
                          className="w-full px-2 py-1 text-xs font-mono font-black text-teal-800 border border-transparent hover:border-teal-300 focus:border-teal-500 rounded focus:outline-hidden bg-transparent text-right"
                        />
                      </td>

                      {/* Loom Waste Kg & Pct */}
                      <td className="p-1 border-r border-slate-200">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={entry.loomWasteKg || ""}
                          onChange={(e) =>
                            handleCellChange(index, "loomWasteKg", parseFloat(e.target.value) || 0)
                          }
                          onFocus={() => setFocusedCell(rowKey, "loomWasteKg")}
                          onBlur={() => clearFocusedCell(rowKey, "loomWasteKg")}
                          placeholder="0.00"
                          className="w-full px-1.5 py-1 text-xs border border-transparent hover:border-slate-300 focus:border-primary rounded focus:outline-hidden bg-transparent text-right font-mono"
                        />
                      </td>
                      <td className="p-1 border-r border-slate-200 text-right font-mono text-[10px] text-slate-500 px-1.5">
                        {entry.loomWastePct > 0 ? `${entry.loomWastePct.toFixed(1)}%` : "—"}
                      </td>

                      {/* Lam Waste Kg & Pct */}
                      <td className="p-1 border-r border-slate-200">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={entry.lamWasteKg || ""}
                          onChange={(e) =>
                            handleCellChange(index, "lamWasteKg", parseFloat(e.target.value) || 0)
                          }
                          onFocus={() => setFocusedCell(rowKey, "lamWasteKg")}
                          onBlur={() => clearFocusedCell(rowKey, "lamWasteKg")}
                          placeholder="0.00"
                          className="w-full px-1.5 py-1 text-xs border border-transparent hover:border-slate-300 focus:border-primary rounded focus:outline-hidden bg-transparent text-right font-mono"
                        />
                      </td>
                      <td className="p-1 border-r border-slate-200 text-right font-mono text-[10px] text-slate-500 px-1.5">
                        {entry.lamWastePct > 0 ? `${entry.lamWastePct.toFixed(1)}%` : "—"}
                      </td>

                      {/* Print Waste Kg & Pct */}
                      <td className="p-1 border-r border-slate-200">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={entry.printWasteKg || ""}
                          onChange={(e) =>
                            handleCellChange(index, "printWasteKg", parseFloat(e.target.value) || 0)
                          }
                          onFocus={() => setFocusedCell(rowKey, "printWasteKg")}
                          onBlur={() => clearFocusedCell(rowKey, "printWasteKg")}
                          placeholder="0.00"
                          className="w-full px-1.5 py-1 text-xs border border-transparent hover:border-slate-300 focus:border-primary rounded focus:outline-hidden bg-transparent text-right font-mono"
                        />
                      </td>
                      <td className="p-1 border-r border-slate-200 text-right font-mono text-[10px] text-slate-500 px-1.5">
                        {entry.printWastePct > 0 ? `${entry.printWastePct.toFixed(1)}%` : "—"}
                      </td>

                      {/* Machine Waste Kg & Pct */}
                      <td className="p-1 border-r border-slate-200">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={entry.machineWasteKg || ""}
                          onChange={(e) =>
                            handleCellChange(index, "machineWasteKg", parseFloat(e.target.value) || 0)
                          }
                          onFocus={() => setFocusedCell(rowKey, "machineWasteKg")}
                          onBlur={() => clearFocusedCell(rowKey, "machineWasteKg")}
                          placeholder="0.00"
                          className="w-full px-1.5 py-1 text-xs border border-transparent hover:border-slate-300 focus:border-primary rounded focus:outline-hidden bg-transparent text-right font-mono"
                        />
                      </td>
                      <td className="p-1 border-r border-slate-200 text-right font-mono text-[10px] text-slate-500 px-1.5">
                        {entry.machineWastePct > 0 ? `${entry.machineWastePct.toFixed(1)}%` : "—"}
                      </td>

                      {/* Cover Patch Waste Kg & Pct */}
                      <td className="p-1 border-r border-slate-200">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={entry.coverPatchWasteKg || ""}
                          onChange={(e) =>
                            handleCellChange(index, "coverPatchWasteKg", parseFloat(e.target.value) || 0)
                          }
                          onFocus={() => setFocusedCell(rowKey, "coverPatchWasteKg")}
                          onBlur={() => clearFocusedCell(rowKey, "coverPatchWasteKg")}
                          placeholder="0.00"
                          className="w-full px-1.5 py-1 text-xs border border-transparent hover:border-slate-300 focus:border-primary rounded focus:outline-hidden bg-transparent text-right font-mono text-indigo-700 font-semibold"
                        />
                      </td>
                      <td className="p-1 border-r border-slate-200 text-right font-mono text-[10px] text-indigo-500 px-1.5">
                        {entry.coverPatchWastePct > 0 ? `${entry.coverPatchWastePct.toFixed(1)}%` : "—"}
                      </td>

                      {/* Total Waste (Kg & %) Auto-calculated */}
                      <td className="p-1 border-r border-slate-200 bg-rose-50/60 text-right font-mono font-bold text-rose-700 px-2">
                        {entry.totalWasteKg > 0 ? entry.totalWasteKg.toFixed(2) : "0.00"}
                      </td>
                      <td className="p-1 border-r border-slate-200 bg-rose-50/40 text-right font-mono text-[10px] text-rose-600 px-1.5">
                        {entry.totalWastePct > 0 ? `${entry.totalWastePct.toFixed(1)}%` : "0.0%"}
                      </td>

                      {/* Net Production (Kg) Auto-calculated */}
                      <td className="p-1 border-r border-slate-200 bg-emerald-50/60 text-right font-mono font-black text-emerald-800 px-2">
                        {entry.netProductionKg > 0 ? entry.netProductionKg.toFixed(1) : "0.0"}
                      </td>

                      {/* Remarks */}
                      <td className="p-1 border-r border-slate-200">
                        <input
                          type="text"
                          value={entry.remarks || ""}
                          onChange={(e) => handleCellChange(index, "remarks", e.target.value)}
                          onFocus={() => setFocusedCell(rowKey, "remarks")}
                          onBlur={() => clearFocusedCell(rowKey, "remarks")}
                          placeholder="Notes..."
                          className="w-full px-2 py-1 text-xs border border-transparent hover:border-slate-300 focus:border-primary rounded focus:outline-hidden bg-transparent text-slate-600"
                        />
                      </td>

                      {/* Action */}
                      <td className="p-1 text-center">
                        {!isReadOnly && canDelete && (
                          <button
                            onClick={() => handleDeleteRow(index)}
                            className="p-1 text-slate-400 hover:text-rose-600 rounded transition-colors opacity-70 group-hover:opacity-100"
                            title="Delete Row"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
            {/* Totals Footer Row */}
            <tfoot className="bg-slate-100 font-black text-slate-900 border-t-2 border-slate-400 text-xs">
              <tr>
                <td className="p-2 border-r border-slate-300 text-center">Σ</td>
                <td colSpan={3} className="p-2 border-r border-slate-300 uppercase">
                  Wastage Totals
                </td>
                <td className="p-2 border-r border-slate-300 text-right font-mono text-teal-800 bg-teal-100">
                  {totals.totalProductionKg.toFixed(1)}
                </td>
                <td className="p-2 border-r border-slate-300 text-right font-mono">
                  {totals.totalLoomWasteKg.toFixed(2)}
                </td>
                <td className="p-2 border-r border-slate-300 text-right font-mono text-[10px] text-slate-500">
                  {totals.totalLoomWastePct.toFixed(1)}%
                </td>
                <td className="p-2 border-r border-slate-300 text-right font-mono">
                  {totals.totalLamWasteKg.toFixed(2)}
                </td>
                <td className="p-2 border-r border-slate-300 text-right font-mono text-[10px] text-slate-500">
                  {totals.totalLamWastePct.toFixed(1)}%
                </td>
                <td className="p-2 border-r border-slate-300 text-right font-mono">
                  {totals.totalPrintWasteKg.toFixed(2)}
                </td>
                <td className="p-2 border-r border-slate-300 text-right font-mono text-[10px] text-slate-500">
                  {totals.totalPrintWastePct.toFixed(1)}%
                </td>
                <td className="p-2 border-r border-slate-300 text-right font-mono">
                  {totals.totalMachineWasteKg.toFixed(2)}
                </td>
                <td className="p-2 border-r border-slate-300 text-right font-mono text-[10px] text-slate-500">
                  {totals.totalMachineWastePct.toFixed(1)}%
                </td>
                <td className="p-2 border-r border-slate-300 text-right font-mono text-indigo-800">
                  {totals.totalCoverPatchWasteKg.toFixed(2)}
                </td>
                <td className="p-2 border-r border-slate-300 text-right font-mono text-[10px] text-indigo-600">
                  {totals.totalCoverPatchWastePct.toFixed(1)}%
                </td>
                <td className="p-2 border-r border-slate-300 text-right font-mono text-rose-800 bg-rose-100">
                  {totals.totalWastageKg.toFixed(2)}
                </td>
                <td className="p-2 border-r border-slate-300 text-right font-mono text-rose-800 bg-rose-100 text-[10px]">
                  {totals.totalWastagePct.toFixed(1)}%
                </td>
                <td className="p-2 border-r border-slate-300 text-right font-mono text-emerald-800 bg-emerald-100">
                  {totals.totalNetProductionKg.toFixed(1)}
                </td>
                <td colSpan={2} className="p-2"></td>
              </tr>
            </tfoot>
          </table>
          </fieldset>
        </div>

        {/* Remarks Section */}
        <div className="p-3 bg-slate-50 border-t border-slate-200 shrink-0">
          <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">
            Wastage Remarks
          </label>
          <textarea
            rows={2}
            disabled={isReadOnly}
            value={remarks}
            onChange={(e) => {
              setRemarks(e.target.value);
              markDirtyAndTriggerAutoSave();
            }}
            placeholder="Shift notes or remarks..."
            className="w-full text-xs p-2.5 border border-slate-200 rounded-lg focus:outline-hidden focus:ring-1 focus:ring-primary bg-white disabled:bg-slate-50"
          />
        </div>
      </div>

      {/* Mobile Cards View */}
      <div className="md:hidden space-y-4">
        <div className="flex items-center justify-between">
          {!isReadOnly ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleSyncFromDailyProduction}
                disabled={linkedProductionEntries.length === 0}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-50 text-sky-700 border border-sky-300 text-xs font-semibold active:scale-95 transition-all"
              >
                <ArrowDownToLine className="w-3.5 h-3.5" />
                <span>Sync ({linkedProductionEntries.length})</span>
              </button>
              <button
                type="button"
                onClick={handleAddRow}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-primary text-white text-xs font-bold shadow-xs active:scale-95 transition-all"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add</span>
              </button>
            </div>
          ) : (
            <div />
          )}
          <span className="text-xs font-bold font-mono text-rose-700 bg-rose-50 px-2.5 py-1 rounded-full border border-rose-200">
            {totals.totalWastageKg.toFixed(1)} kg waste
          </span>
        </div>

        {/* Mobile Cards List */}
        <fieldset disabled={isReadOnly} className="space-y-3 border-0 p-0 m-0 min-w-0 block">
          {entries.length === 0 ? (
            <div className="bg-white rounded-xl border border-dashed border-slate-300 p-8 text-center text-slate-400 text-xs">
              No wastage entries. Tap &quot;Sync&quot; or &quot;Add&quot; to begin.
            </div>
          ) : (
            entries.map((entry, index) => {
              const rowKey = getValvomaticWastageRowKey(entry, index);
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
                        {entry.rollNumber ? entry.rollNumber : `Roll ${index + 1}`}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      {entry.totalWasteKg > 0 && (
                        <span className="text-xs font-black font-mono text-rose-700 bg-rose-50 px-2 py-0.5 rounded-md border border-rose-200">
                          {entry.totalWasteKg.toFixed(2)} kg ({entry.totalWastePct.toFixed(1)}%)
                        </span>
                      )}
                      {!isReadOnly && canDelete && (
                        <button
                          type="button"
                          onClick={() => handleDeleteRow(index)}
                          className="p-1 text-slate-400 hover:text-rose-600 rounded active:scale-90 transition-all"
                          title="Delete row"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="p-3.5 space-y-3 text-xs">
                    {/* Roll No -> Quality -> Company Name & Gross Prod */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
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
                          value={entry.quality || ""}
                          onChange={(newVal) => handleCellChange(index, "quality", newVal)}
                          onFocus={() => setFocusedCell(rowKey, "quality")}
                          onBlur={() => clearFocusedCell(rowKey, "quality")}
                          placeholder="Select quality..."
                          compact={false}
                          inputClassName="h-9 text-xs font-semibold"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2 sm:col-span-2">
                        <div>
                          <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                            Company Name
                          </label>
                          <input
                            type="text"
                            value={entry.companyName || ""}
                            onChange={(e) => handleCellChange(index, "companyName", e.target.value)}
                            onFocus={() => setFocusedCell(rowKey, "companyName")}
                            onBlur={() => clearFocusedCell(rowKey, "companyName")}
                            placeholder="Company..."
                            className="w-full h-9 px-2.5 text-xs font-medium border border-slate-200 rounded-md focus:ring-1 focus:ring-primary"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-teal-800 mb-0.5">
                            Gross Prod (Kg)
                          </label>
                          <input
                            type="number"
                            step="0.1"
                            value={entry.productionKg || ""}
                            onChange={(e) => handleCellChange(index, "productionKg", parseFloat(e.target.value) || 0)}
                            onFocus={() => setFocusedCell(rowKey, "productionKg")}
                            onBlur={() => clearFocusedCell(rowKey, "productionKg")}
                            placeholder="0.0"
                            className="w-full h-9 px-2.5 text-xs font-mono font-black text-teal-900 bg-teal-50/40 border border-teal-200 rounded-md focus:ring-1 focus:ring-teal-500"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Scrap Streams Input Grid */}
                    <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-100 space-y-2">
                      <span className="text-[10px] font-bold uppercase text-slate-600 tracking-wider block">
                        Scrap Streams (Kg)
                      </span>
                      <div className="grid grid-cols-3 gap-2 text-center">
                        <div>
                          <span className="text-[9px] uppercase font-bold text-slate-500 block">Loom Waste</span>
                          <input
                            type="number"
                            step="0.01"
                            value={entry.loomWasteKg || ""}
                            onChange={(e) => handleCellChange(index, "loomWasteKg", parseFloat(e.target.value) || 0)}
                            onFocus={() => setFocusedCell(rowKey, "loomWasteKg")}
                            onBlur={() => clearFocusedCell(rowKey, "loomWasteKg")}
                            placeholder="0.00"
                            className="w-full h-7 text-center font-mono font-bold text-xs border border-slate-200 rounded bg-white"
                          />
                          <span className="text-[9px] text-slate-400 font-mono block mt-0.5">
                            {entry.loomWastePct > 0 ? `${entry.loomWastePct.toFixed(1)}%` : "—"}
                          </span>
                        </div>
                        <div>
                          <span className="text-[9px] uppercase font-bold text-slate-500 block">Lam Waste</span>
                          <input
                            type="number"
                            step="0.01"
                            value={entry.lamWasteKg || ""}
                            onChange={(e) => handleCellChange(index, "lamWasteKg", parseFloat(e.target.value) || 0)}
                            onFocus={() => setFocusedCell(rowKey, "lamWasteKg")}
                            onBlur={() => clearFocusedCell(rowKey, "lamWasteKg")}
                            placeholder="0.00"
                            className="w-full h-7 text-center font-mono font-bold text-xs border border-slate-200 rounded bg-white"
                          />
                          <span className="text-[9px] text-slate-400 font-mono block mt-0.5">
                            {entry.lamWastePct > 0 ? `${entry.lamWastePct.toFixed(1)}%` : "—"}
                          </span>
                        </div>
                        <div>
                          <span className="text-[9px] uppercase font-bold text-slate-500 block">Print Waste</span>
                          <input
                            type="number"
                            step="0.01"
                            value={entry.printWasteKg || ""}
                            onChange={(e) => handleCellChange(index, "printWasteKg", parseFloat(e.target.value) || 0)}
                            onFocus={() => setFocusedCell(rowKey, "printWasteKg")}
                            onBlur={() => clearFocusedCell(rowKey, "printWasteKg")}
                            placeholder="0.00"
                            className="w-full h-7 text-center font-mono font-bold text-xs border border-slate-200 rounded bg-white"
                          />
                          <span className="text-[9px] text-slate-400 font-mono block mt-0.5">
                            {entry.printWastePct > 0 ? `${entry.printWastePct.toFixed(1)}%` : "—"}
                          </span>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-center pt-1 border-t border-slate-200/60">
                        <div>
                          <span className="text-[9px] uppercase font-bold text-amber-700 block">Machine Waste</span>
                          <input
                            type="number"
                            step="0.01"
                            value={entry.machineWasteKg || ""}
                            onChange={(e) => handleCellChange(index, "machineWasteKg", parseFloat(e.target.value) || 0)}
                            onFocus={() => setFocusedCell(rowKey, "machineWasteKg")}
                            onBlur={() => clearFocusedCell(rowKey, "machineWasteKg")}
                            placeholder="0.00"
                            className="w-full h-7 text-center font-mono font-bold text-xs border border-amber-200 rounded bg-white text-amber-800"
                          />
                          <span className="text-[9px] text-amber-600 font-mono block mt-0.5">
                            {entry.machineWastePct > 0 ? `${entry.machineWastePct.toFixed(1)}%` : "—"}
                          </span>
                        </div>
                        <div>
                          <span className="text-[9px] uppercase font-bold text-indigo-700 block">Cover Patch Waste</span>
                          <input
                            type="number"
                            step="0.01"
                            value={entry.coverPatchWasteKg || ""}
                            onChange={(e) => handleCellChange(index, "coverPatchWasteKg", parseFloat(e.target.value) || 0)}
                            onFocus={() => setFocusedCell(rowKey, "coverPatchWasteKg")}
                            onBlur={() => clearFocusedCell(rowKey, "coverPatchWasteKg")}
                            placeholder="0.00"
                            className="w-full h-7 text-center font-mono font-bold text-xs border border-indigo-200 rounded bg-white text-indigo-800"
                          />
                          <span className="text-[9px] text-indigo-600 font-mono block mt-0.5">
                            {entry.coverPatchWastePct > 0 ? `${entry.coverPatchWastePct.toFixed(1)}%` : "—"}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Waste & Net Yield Summary Pills */}
                    <div className="grid grid-cols-2 gap-2">
                      <div className="bg-rose-50/60 p-2 rounded-lg border border-rose-200 flex items-center justify-between">
                        <div>
                          <span className="text-[10px] uppercase font-bold text-rose-700 block">Total Waste</span>
                          <span className="text-[10px] text-rose-600 font-mono">{entry.totalWastePct.toFixed(1)}% of prod</span>
                        </div>
                        <span className="font-mono font-black text-rose-800 text-sm">
                          {entry.totalWasteKg.toFixed(2)} kg
                        </span>
                      </div>
                      <div className="bg-emerald-50/60 p-2 rounded-lg border border-emerald-200 flex items-center justify-between">
                        <div>
                          <span className="text-[10px] uppercase font-bold text-emerald-700 block">Net Good Prod</span>
                          <span className="text-[10px] text-emerald-600">Net yield</span>
                        </div>
                        <span className="font-mono font-black text-emerald-800 text-sm">
                          {entry.netProductionKg.toFixed(1)} kg
                        </span>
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
                        placeholder="Scrap observations or recycling notes..."
                        className="w-full h-8 px-2.5 text-xs border border-slate-200 rounded-md focus:ring-1 focus:ring-primary"
                      />
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </fieldset>

        {/* Mobile Remarks Card */}
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-2xs">
          <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1">
            Wastage Remarks / Scrap Observations / Recycling Route
          </label>
          <textarea
            rows={2}
            disabled={isReadOnly}
            value={remarks}
            onChange={(e) => {
              setRemarks(e.target.value);
              markDirtyAndTriggerAutoSave();
            }}
            placeholder="Add any specific observations for this shift's scrap generation..."
            className="w-full text-xs p-2.5 border border-slate-200 rounded-lg focus:outline-hidden focus:ring-1 focus:ring-primary bg-white disabled:bg-slate-50"
          />
        </div>

        {/* Mobile Sticky Actions Bar */}
        <div className="sticky bottom-3 z-20 bg-slate-900 text-white rounded-2xl p-3 shadow-xl border border-slate-800 flex items-center justify-between gap-3">
          <div className="leading-tight">
            <span className="text-[10px] uppercase font-bold text-slate-400 block">Total Shift Scrap</span>
            <div className="flex items-center gap-2">
              <span className="text-base font-black font-mono text-rose-400">
                {totals.totalWastageKg.toFixed(1)} <span className="text-xs font-normal">kg</span>
              </span>
              <span className="text-xs text-amber-300 font-mono">
                ({totals.totalWastagePct.toFixed(1)}%)
              </span>
              <span className="text-[10px] text-emerald-400 font-mono font-bold ml-1">
                Net: {totals.totalNetProductionKg.toFixed(1)} kg
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {!isReadOnly && (
              <button
                type="button"
                onClick={() => executeSave("SUBMITTED")}
                disabled={saving}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold active:scale-95 transition-all flex items-center gap-1.5 shadow-lg shadow-emerald-950/40"
              >
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileCheck className="h-3.5 w-3.5" />}
                <span>Submit</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Formal Wastage Print Modal */}
      <ValvomaticWastagePrintModal
        open={isPrintModalOpen}
        onOpenChange={setIsPrintModalOpen}
        data={currentReportData}
      />
    </div>
  );
}
