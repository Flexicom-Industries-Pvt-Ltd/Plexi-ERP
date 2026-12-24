"use client";

import React, { useState, useEffect, useTransition, useMemo, useRef, useCallback } from "react";
import { format } from "date-fns";
import {
  Calendar as CalendarIcon,
  User,
  Printer,
  FileSpreadsheet,
  CheckCircle2,
  FlaskConical,
  Maximize2,
  Minimize2,
  Loader2,
  AlertCircle,
  RotateCcw,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import {
  calculateRawMaterialRow,
  computeRawMaterialTotals,
  getLaminationRawMaterialLabel,
  LaminationRawMaterialReportData,
  LaminationRawMaterialType,
  normalizeLaminationRawMaterialType,
  RawMaterialEntryItem,
  recalculateEntryWithPercentage,
  validateRawMaterialPercentages,
} from "@/lib/lamination/lamination-raw-material-types";
import {
  reconcileServerRawMaterialEntries,
  serializeRawMaterialPayload,
  getRawMaterialRowKey,
  FocusedRawMaterialCell,
} from "@/lib/lamination/raw-material-google-docs-sync";
import dynamic from "next/dynamic";
import { useProductionRealtime } from "@/hooks/useProductionRealtime";
import { useDebouncedAutoSave } from "@/hooks/useDebouncedAutoSave";
import { RealtimeSyncBadge } from "@/components/production/RealtimeSyncBadge";
import { AutoSaveStatusPill } from "@/components/production/AutoSaveStatusPill";
import { exportRawMaterialReportExcel } from "@/lib/lamination/raw-material-export";
import { UniversalPersonnelInput } from "@/components/ui/UniversalPersonnelInput";
import { UniversalShiftSelector } from "@/components/production/UniversalShiftSelector";
import { useModulePermissions } from "@/components/providers/PermissionsProvider";

const RawMaterialPrintModal = dynamic(
  () => import("./RawMaterialPrintModal").then((m) => m.RawMaterialPrintModal),
  { ssr: false }
);

interface LaminationRawMaterialEntryClientProps {
  materialType?: LaminationRawMaterialType;
}

export function LaminationRawMaterialEntryClient({
  materialType: initialMaterialType = "BODY",
}: LaminationRawMaterialEntryClientProps) {
  const materialType = normalizeLaminationRawMaterialType(initialMaterialType);
  const isPatch = materialType === "PATCH";
  const typeLabel = getLaminationRawMaterialLabel(materialType);
  const { canWrite } = useModulePermissions(["LAMINATION", "PRODUCTION"]);
  const [date, setDate] = useState<string>(format(new Date(), "yyyy-MM-dd"));
  const [shiftName, setShiftName] = useState<string>("Day Shift");
  const [operatorName, setOperatorName] = useState<string>("");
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

  // Input Totals at the top of cards
  const [manualTotalInput, setManualTotalInput] = useState<string>("");
  const [machineTotalInput, setMachineTotalInput] = useState<string>("");

  // Line items & inline percentage drafts
  const [entries, setEntries] = useState<RawMaterialEntryItem[]>([]);
  const [percentageDrafts, setPercentageDrafts] = useState<Record<string, string>>({});
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isPending, startTransition] = useTransition();

  // Google Docs Concurrent Sync & Typing Isolation Refs
  const lastSavedPayloadRef = useRef<string>("");
  const hasUnsavedLocalEditsRef = useRef<boolean>(false);
  const activeFocusedCellRef = useRef<FocusedRawMaterialCell | null>(null);
  const isMachineAutoDistributedRef = useRef<boolean>(false);
  const masterPercentagesRef = useRef<Record<string, number>>({});

  const latestDataRef = useRef({
    date,
    shiftName,
    materialType,
    operatorName,
    status,
    remarks,
    entries,
    manualTotalInput,
  });
  latestDataRef.current = {
    date,
    shiftName,
    materialType,
    operatorName,
    status,
    remarks,
    entries,
    manualTotalInput,
  };

  const [, setFocusedCellState] = useState<FocusedRawMaterialCell | null>(null);

  const setFocusedCell = useCallback((rowKey: string, field: keyof RawMaterialEntryItem) => {
    const next = { rowKey, field };
    activeFocusedCellRef.current = next;
    setFocusedCellState(next);
  }, []);

  const clearFocusedCell = useCallback(() => {
    activeFocusedCellRef.current = null;
    setFocusedCellState(null);
  }, []);

  // Print Modal
  const [isPrintModalOpen, setIsPrintModalOpen] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [mobileTab, setMobileTab] = useState<"reconcile" | "manual" | "machine" | "diff">("reconcile");

  // Close fullscreen on Escape
  useEffect(() => {
    if (!isFullscreen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsFullscreen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isFullscreen]);

  // Fetch report for Date + Shift with non-destructive 3-way reconciliation
  const fetchReport = useCallback(async (silent: boolean = false) => {
    if (!silent) setIsLoading(true);
    try {
      const res = await fetch(
        `/api/production/lamination/raw-materials/reports?date=${encodeURIComponent(
          date
        )}&shiftName=${encodeURIComponent(shiftName)}&materialType=${materialType}&_t=${Date.now()}`,
        { cache: "no-store" }
      );
      const data = await res.json();

      if (data.success) {
        if (Array.isArray(data.masterMaterials)) {
          const masterMap: Record<string, number> = {};
          data.masterMaterials.forEach((m: { id?: string; name?: string; percentage?: number }) => {
            if (m.id) masterMap[`rm-${m.id}`] = Number(m.percentage) || 0;
            if (m.name) masterMap[m.name.trim().toLowerCase()] = Number(m.percentage) || 0;
          });
          masterPercentagesRef.current = masterMap;
        }

        if (data.exists && data.report) {
          const rep = data.report;
          const numManual = Number(rep.manualTotalKg) || 0;
          if (!hasUnsavedLocalEditsRef.current) {
            setOperatorName(rep.operatorName || "");
            setStatus(rep.status || "DRAFT");
            setRemarks(rep.remarks || "");
            setManualTotalInput(String(rep.manualTotalKg || 0));
            setMachineTotalInput(String(rep.machineTotalKg || 0));
            setPercentageDrafts({});
            isMachineAutoDistributedRef.current = false;
          }

          const incomingEntries = rep.entries || [];

          setEntries((prev) => {
            if (prev.length === 0 && !hasUnsavedLocalEditsRef.current) {
              lastSavedPayloadRef.current = serializeRawMaterialPayload(rep, incomingEntries);
              return incomingEntries;
            }
            const reconciled = reconcileServerRawMaterialEntries({
              localEntries: prev,
              incomingEntries,
              focusedCell: activeFocusedCellRef.current,
              hasUnsavedLocalEdits: hasUnsavedLocalEditsRef.current,
              manualTotalKg: numManual,
            });
            if (!hasUnsavedLocalEditsRef.current) {
              lastSavedPayloadRef.current = serializeRawMaterialPayload(rep, incomingEntries);
            }
            return reconciled;
          });
        } else if (!hasUnsavedLocalEditsRef.current) {
          // Initialize fresh draft using master materials
          const initialEntries: RawMaterialEntryItem[] = (
            data.templateEntries || []
          ).map((t: { rawMaterialId?: string; materialName: string; percentage: number; sequence: number }) => ({
            rawMaterialId: t.rawMaterialId,
            materialName: t.materialName,
            percentage: t.percentage,
            manualKg: 0,
            machineKg: 0,
            diffKg: 0,
            sequence: t.sequence,
            remarks: "",
          }));

          setEntries(initialEntries);
          setPercentageDrafts({});
          isMachineAutoDistributedRef.current = false;
          setManualTotalInput("");
          setMachineTotalInput("");
          setOperatorName("");
          setStatus("DRAFT");
          setRemarks("");
          lastSavedPayloadRef.current = "";
        }
      } else if (!silent) {
        toast.error(data.error || "Failed to load report");
      }
    } catch (err) {
      console.error(err);
      if (!silent) toast.error("Error loading report");
    } finally {
      if (!silent) setIsLoading(false);
    }
  }, [date, shiftName, materialType]);

  useEffect(() => {
    fetchReport(false);
  }, [fetchReport]);

  const realtime = useProductionRealtime({
    module: "lamination",
    sheet: isPatch ? "patch-raw-materials" : "raw-materials",
    date,
    shift: shiftName,
    onSync: (event) => {
      // Echo suppression: ignore updates sent by this client session
      if (event?.clientId === realtime.clientId) return;
      fetchReport(true);
    },
  });

  // Tab switch / sleep wake-up listeners to pull latest edits silently upon return
  useEffect(() => {
    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === "visible" && date && shiftName) {
        fetchReport(true);
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityOrFocus);
    window.addEventListener("focus", handleVisibilityOrFocus);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
      window.removeEventListener("focus", handleVisibilityOrFocus);
    };
  }, [date, shiftName, fetchReport]);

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
      if (!current.date || !current.shiftName || current.entries.length === 0) {
        return "skipped";
      }

      const pctCheck = validateRawMaterialPercentages(current.entries);
      if (!pctCheck.valid) {
        return "skipped";
      }

      const numManual = parseFloat(current.manualTotalInput) || 0;
      const payloadString = serializeRawMaterialPayload(
        {
          date: current.date,
          shiftName: current.shiftName,
          materialType: current.materialType,
          operatorName: current.operatorName,
          supervisorName: null,
          status: current.status,
          remarks: current.remarks,
          manualTotalKg: numManual,
        },
        current.entries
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

      const res = await fetch("/api/production/lamination/raw-materials/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: bodyStr,
        keepalive: keepalive && bodyStr.length <= 60000,
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data?.error || `Auto-save failed (HTTP ${res.status})`);
      }

      lastSavedPayloadRef.current = payloadString;
      hasUnsavedLocalEditsRef.current = false;
      if (Array.isArray(data.report?.entries)) {
        setEntries((prev) =>
          reconcileServerRawMaterialEntries({
            localEntries: prev,
            incomingEntries: data.report.entries,
            focusedCell: activeFocusedCellRef.current,
            hasUnsavedLocalEdits: hasUnsavedLocalEditsRef.current,
            manualTotalKg: numManual,
          })
        );
      }
      broadcastSyncRef.current?.({
        action: current.status === "SUBMITTED" ? "SUBMIT" : "SAVE",
        date: current.date,
        shift: current.shiftName,
      });
      return "saved";
    },
  });

  const isAutoSaving = autoSave.isAutoSaving;
  const lastAutoSavedAt = autoSave.lastAutoSavedAt;

  // Trigger debounced auto-save only when recipe percentages total 100%
  const triggerAutoSave = useCallback(
    (entriesToCheck?: RawMaterialEntryItem[]) => {
      hasUnsavedLocalEditsRef.current = true;
      markLocalEditRef.current?.();
      const targetEntries = entriesToCheck ?? latestDataRef.current.entries;
      const pctCheck = validateRawMaterialPercentages(targetEntries);
      if (!pctCheck.valid) {
        autoSave.cancel();
        return;
      }
      autoSave.markDirtyAndSchedule();
    },
    [autoSave.cancel, autoSave.markDirtyAndSchedule]
  );

  // Handle Manual Total Input Change
  const handleManualTotalChange = (valStr: string) => {
    setManualTotalInput(valStr);
    const numTotal = parseFloat(valStr) || 0;

    setEntries((prev) =>
      prev.map((entry) => {
        const { manualKg, diffKg } = calculateRawMaterialRow(
          numTotal,
          entry.machineKg,
          entry.percentage
        );
        return {
          ...entry,
          manualKg,
          diffKg,
        };
      })
    );
    triggerAutoSave();
  };

  // Handle Editable Percentage Change in Manual Input (syncs live to Machine Input as well)
  const handlePercentageChange = (index: number, valStr: string) => {
    const target = entries[index];
    if (!target) return;

    const rowKey = getRawMaterialRowKey(target, index);
    setPercentageDrafts((prev) => ({ ...prev, [rowKey]: valStr }));

    const numManualTotal = parseFloat(manualTotalInput) || 0;
    const numMachineTotal = parseFloat(machineTotalInput) || 0;
    const rawParsed = valStr.trim() === "" ? 0 : parseFloat(valStr);
    const nextPct = Number.isFinite(rawParsed) ? rawParsed : 0;

    const nextEntries = entries.map((entry, i) =>
      i === index
        ? recalculateEntryWithPercentage(
            entry,
            nextPct,
            numManualTotal,
            numMachineTotal,
            isMachineAutoDistributedRef.current
          )
        : entry
    );

    if (isMachineAutoDistributedRef.current) {
      const sumMachine = nextEntries.reduce((sum, item) => sum + (Number(item.machineKg) || 0), 0);
      setMachineTotalInput(String(Number(sumMachine.toFixed(2))));
    }

    setEntries(nextEntries);
    triggerAutoSave(nextEntries);
  };

  const handlePercentageBlur = (index: number) => {
    const target = entries[index];
    if (target) {
      const rowKey = getRawMaterialRowKey(target, index);
      setPercentageDrafts((prev) => {
        if (!(rowKey in prev)) return prev;
        const copy = { ...prev };
        delete copy[rowKey];
        return copy;
      });
    }
    clearFocusedCell();
  };

  // Restore Data Centre master percentages in 1 click
  const handleResetMasterPercentages = () => {
    const numManualTotal = parseFloat(manualTotalInput) || 0;
    const numMachineTotal = parseFloat(machineTotalInput) || 0;
    const nextEntries = entries.map((entry) => {
      const masterPct =
        (entry.rawMaterialId ? masterPercentagesRef.current[`rm-${entry.rawMaterialId}`] : undefined) ??
        masterPercentagesRef.current[entry.materialName.trim().toLowerCase()];
      if (masterPct === undefined) return entry;
      return recalculateEntryWithPercentage(
        entry,
        masterPct,
        numManualTotal,
        numMachineTotal,
        isMachineAutoDistributedRef.current
      );
    });

    if (isMachineAutoDistributedRef.current) {
      const sumMachine = nextEntries.reduce((sum, item) => sum + (Number(item.machineKg) || 0), 0);
      setMachineTotalInput(String(Number(sumMachine.toFixed(2))));
    }

    setPercentageDrafts({});
    setEntries(nextEntries);
    triggerAutoSave(nextEntries);
  };

  // Handle Machine Total Input Change (auto-distributes to rows using current percentages)
  const handleMachineTotalChange = (valStr: string) => {
    isMachineAutoDistributedRef.current = true;
    setMachineTotalInput(valStr);
    const numMachineTotal = parseFloat(valStr) || 0;
    const numManualTotal = parseFloat(manualTotalInput) || 0;

    setEntries((prev) =>
      prev.map((entry) => {
        const initialMachine = Number(
          ((numMachineTotal * (entry.percentage || 0)) / 100).toFixed(2)
        );
        const { manualKg, diffKg } = calculateRawMaterialRow(
          numManualTotal,
          initialMachine,
          entry.percentage
        );
        return {
          ...entry,
          manualKg,
          machineKg: initialMachine,
          diffKg,
        };
      })
    );
    triggerAutoSave();
  };

  // Handle Individual Machine Row Value Edit
  const handleMachineRowChange = (index: number, valStr: string) => {
    isMachineAutoDistributedRef.current = false;
    const machineVal = parseFloat(valStr) || 0;
    const numManualTotal = parseFloat(manualTotalInput) || 0;

    setEntries((prev) => {
      const next = [...prev];
      const target = next[index];
      const { manualKg, diffKg } = calculateRawMaterialRow(
        numManualTotal,
        machineVal,
        target.percentage
      );
      next[index] = {
        ...target,
        manualKg,
        machineKg: machineVal,
        diffKg,
      };

      const sumMachine = next.reduce(
        (sum, item) => sum + (Number(item.machineKg) || 0),
        0
      );
      setMachineTotalInput(String(Number(sumMachine.toFixed(2))));
      return next;
    });
    triggerAutoSave();
  };

  // Handle Remarks Row Edit
  const handleRemarksChange = (index: number, val: string) => {
    setEntries((prev) => {
      const next = [...prev];
      next[index] = { ...next[index], remarks: val };
      return next;
    });
    triggerAutoSave();
  };

  // Computed totals & 100% validation gate
  const numManual = parseFloat(manualTotalInput) || 0;
  const totals = useMemo(() => {
    return computeRawMaterialTotals(entries, numManual);
  }, [entries, numManual]);

  const pctValidation = useMemo(() => {
    return validateRawMaterialPercentages(entries);
  }, [entries]);

  const canProceedWithRecipe = entries.length > 0 && pctValidation.valid;

  const hasMasterPctDifference = useMemo(() => {
    return entries.some((entry) => {
      const masterPct =
        (entry.rawMaterialId ? masterPercentagesRef.current[`rm-${entry.rawMaterialId}`] : undefined) ??
        masterPercentagesRef.current[entry.materialName.trim().toLowerCase()];
      return masterPct !== undefined && Math.abs((Number(entry.percentage) || 0) - masterPct) > 0.01;
    });
  }, [entries]);

  // Prevent browser close / reload if unsaved edits violate 100% recipe gate
  useEffect(() => {
    const handleInvalidExit = (e: BeforeUnloadEvent) => {
      if (hasUnsavedLocalEditsRef.current && entries.length > 0 && !pctValidation.valid) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handleInvalidExit);
    return () => window.removeEventListener("beforeunload", handleInvalidExit);
  }, [entries.length, pctValidation.valid]);

  // Submit final report (hard-blocked unless recipe percentages equal 100%)
  const handleSave = (targetStatus: "SUBMITTED" = "SUBMITTED") => {
    if (isReadOnly) return;
    if (!pctValidation.valid) {
      toast.error(pctValidation.error || "Total recipe percentage must equal 100% before submitting.");
      return;
    }

    const finalStatus = targetStatus;
    autoSave.cancel();
    startTransition(async () => {
      try {
        const payload = {
          date,
          shiftName,
          materialType,
          operatorName: operatorName.trim() || null,
          manualTotalKg: totals.manualTotalKg,
          machineTotalKg: totals.machineTotalKg,
          diffTotalKg: totals.diffTotalKg,
          status: finalStatus,
          remarks: remarks.trim() || null,
          entries,
          clientId: realtime.clientId,
        };

        const res = await fetch("/api/production/lamination/raw-materials/reports", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });

        const data = await res.json();
        if (res.ok && data.success) {
          setStatus(finalStatus);
          hasUnsavedLocalEditsRef.current = false;
          lastSavedPayloadRef.current = serializeRawMaterialPayload(
            { date, shiftName, materialType, operatorName, supervisorName: null, status: finalStatus, remarks, manualTotalKg: totals.manualTotalKg },
            entries
          );
          autoSave.reset(new Date());
          realtime.broadcastSync({
            action: "SUBMIT",
            date,
            shift: shiftName,
          });
          toast.success(`Lamination ${typeLabel} Raw Material report submitted successfully`);
          fetchReport(true);
        } else {
          toast.error(data.error || "Failed to save report");
        }
      } catch (err) {
        console.error(err);
        toast.error("Error saving report");
      }
    });
  };

  // Current report data object for print and excel export
  const currentReportData: LaminationRawMaterialReportData = {
    date,
    shiftName,
    materialType,
    operatorName,
    manualTotalKg: totals.manualTotalKg,
    machineTotalKg: totals.machineTotalKg,
    diffTotalKg: totals.diffTotalKg,
    status,
    remarks,
    entries,
  };

  const netDiffSign = totals.diffTotalKg > 0 ? `+${totals.diffTotalKg}` : `${totals.diffTotalKg}`;
  const netDiffColor =
    totals.diffTotalKg > 0
      ? "text-emerald-700 bg-emerald-50 border-emerald-200"
      : totals.diffTotalKg < 0
      ? "text-amber-700 bg-amber-50 border-amber-200"
      : "text-slate-700 bg-slate-100 border-slate-200";

  return (
    <div className={`space-y-5 font-sans pb-16 ${
      isFullscreen
        ? "fixed inset-0 z-50 bg-background p-4 md:p-6 overflow-auto h-screen w-screen pb-6"
        : ""
    }`}>
      {/* Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b pb-5">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="p-2.5 rounded-xl bg-purple-500/10 text-purple-600">
              <FlaskConical className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-3">
                {typeLabel} Raw Material Entry &amp; Reconciliation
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

        {/* Global Action Buttons */}
        <div className="flex flex-wrap items-center gap-2">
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
            saveError={
              entries.length > 0 && !pctValidation.valid
                ? `Total ${pctValidation.totalPercentage.toFixed(1)}% (need 100%)`
                : autoSave.autoSaveError
            }
            onRetry={() => {
              if (!pctValidation.valid) {
                toast.error(pctValidation.error || "Total recipe percentage must equal 100%");
                return;
              }
              void autoSave.flush();
            }}
          />

          <Button
            variant="outline"
            size="sm"
            onClick={() => exportRawMaterialReportExcel(currentReportData)}
            disabled={!canProceedWithRecipe}
            title={!canProceedWithRecipe ? "Total recipe percentage must equal 100%" : "Export to Excel"}
            className="h-9 text-xs border-slate-200 hover:bg-slate-50"
          >
            <FileSpreadsheet className="h-4 w-4 mr-1.5 text-emerald-600" />
            Excel Export
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={() => setIsPrintModalOpen(true)}
            disabled={!canProceedWithRecipe}
            title={!canProceedWithRecipe ? "Total recipe percentage must equal 100%" : "Print Report"}
            className="h-9 text-xs border-slate-200 hover:bg-slate-50"
          >
            <Printer className="h-4 w-4 mr-1.5 text-sky-600" />
            Print Report
          </Button>

          {!isReadOnly && (
            <Button
              size="sm"
              onClick={() => handleSave("SUBMITTED")}
              disabled={isPending || isLoading || !canProceedWithRecipe}
              title={!canProceedWithRecipe ? "Total recipe percentage must equal 100%" : "Submit Report"}
              className="h-9 text-xs bg-sky-600 hover:bg-sky-700 text-white shadow-xs disabled:opacity-50"
            >
              {isPending ? (
                <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
              ) : (
                <CheckCircle2 className="h-4 w-4 mr-1.5" />
              )}
              Submit Report
            </Button>
          )}
        </div>
      </div>

      {/* Shift & Date Control Bar */}
      <div className="bg-white p-4 rounded-xl border border-slate-200/80 shadow-xs">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 items-end">
          {/* Date */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1.5">
              <CalendarIcon className="h-3.5 w-3.5 text-slate-400" />
              Date
            </label>
            <Input
              type="date"
              value={date}
              onChange={(e) => {
                if (hasUnsavedLocalEditsRef.current && entries.length > 0 && !pctValidation.valid) {
                  toast.error("Total recipe percentage must equal 100% before changing date.");
                  return;
                }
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
                if (hasUnsavedLocalEditsRef.current && entries.length > 0 && !pctValidation.valid) {
                  toast.error("Total recipe percentage must equal 100% before changing shift.");
                  return;
                }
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
              Operator / Technician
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
        </div>

        {/* Remarks Input */}
        <div className="mt-3.5 pt-3 border-t border-slate-100 flex items-center gap-2">
          <span className="text-xs font-semibold text-slate-600 whitespace-nowrap">
            Shift Remarks:
          </span>
          <Input
            disabled={isReadOnly}
            placeholder="Optional production notes, hopper balance, polymer grades..."
            value={remarks}
            onChange={(e) => {
              setRemarks(e.target.value);
              triggerAutoSave();
            }}
            className="h-8.5 text-xs bg-slate-50/50"
          />
        </div>
      </div>

      {/* ========================================================================= */}
      {/* DESKTOP VIEW: Bento Grid Matrix (100% Preserved)                           */}
      {/* ========================================================================= */}
      <div className="hidden md:block space-y-5">
        {/* Table / Grid Toolbar */}
        <div className="p-3 bg-white rounded-lg border border-slate-200 shadow-2xs flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsFullscreen(!isFullscreen)}
              className="h-8 text-xs border-slate-300 hover:bg-slate-100 flex items-center gap-1.5 cursor-pointer active:scale-95"
              title={isFullscreen ? "Collapse back to normal view (Esc)" : "Expand view to fullscreen"}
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
            <span className="h-2 w-2 rounded-full bg-purple-600"></span>
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
              {typeLabel} Raw Material Reconciliation Matrix (Recipe Target vs Machine Actuals)
            </h3>
          </div>

          <div className="flex items-center gap-3 text-xs text-slate-500">
            {entries.length > 0 && (
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
                  pctValidation.valid
                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                    : "bg-rose-50 text-rose-700 border-rose-200"
                }`}
              >
                {!pctValidation.valid && <AlertCircle className="h-3 w-3 shrink-0" />}
                <span>
                  Recipe: {pctValidation.totalPercentage.toFixed(1)}%
                  {!pctValidation.valid &&
                    ` (${pctValidation.remainingPercentage > 0 ? `+${pctValidation.remainingPercentage.toFixed(1)}% left` : `${pctValidation.remainingPercentage.toFixed(1)}% over`})`}
                </span>
              </span>
            )}
            <span>Net Variance: <strong className={totals.diffTotalKg >= 0 ? "text-emerald-600" : "text-amber-600"}>{netDiffSign} kg</strong></span>
          </div>
        </div>

        {/* 3-Section Bento Grid: Manual - Machine = Diff */}
        <fieldset disabled={isReadOnly} className="border-0 p-0 m-0 min-w-0 block">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
          {/* CARD 1: MANUAL USAGE (Theoretical Recipe) */}
          <div className="lg:col-span-4 bg-white rounded-lg border border-slate-200 shadow-sm overflow-hidden flex flex-col">
            <div className="bg-sky-50/70 border-b border-sky-100 p-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-sky-600"></span>
                <h3 className="text-xs font-bold text-sky-950 uppercase tracking-wider">
                  1. Manual Input
                </h3>
              </div>
              <span className="text-[11px] text-sky-700 font-semibold">
                Recipe Target
              </span>
            </div>

            <div className="p-3 bg-sky-50/30 border-b border-slate-100">
              <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wide mb-1">
                Total Usage (kg)
              </label>
              <div className="relative">
                <Input
                  type="number"
                  step="0.1"
                  min="0"
                  placeholder="Enter Total Usage (kg)"
                  value={manualTotalInput}
                  onChange={(e) => handleManualTotalChange(e.target.value)}
                  className="h-10 text-sm font-bold bg-white text-slate-900 border-sky-200 focus-visible:ring-sky-500 pr-12"
                />
                <span className="absolute right-3 top-2.5 text-xs font-bold text-slate-400">
                  kg
                </span>
              </div>
              <p className="text-[10px] text-slate-500 mt-1">
                Entering total will auto-calculate material quantities by percentage.
              </p>
            </div>

            {/* Rows for Manual (Editable Percentage) */}
            <div className="p-2 space-y-1.5 flex-1">
              {entries.length === 0 ? (
                <p className="text-xs text-slate-400 text-center py-6">
                  No materials configured in Data Centre.
                </p>
              ) : (
                entries.map((entry, idx) => {
                  const rowKey = getRawMaterialRowKey(entry, idx);
                  const draftVal =
                    percentageDrafts[rowKey] ?? String(Number(entry.percentage ?? 0));
                  return (
                    <div
                      key={idx}
                      className="flex items-center justify-between p-2 rounded bg-slate-50/80 border border-slate-100 text-xs gap-2"
                    >
                      <div className="min-w-0 flex-1 flex items-center justify-between gap-2">
                        <p className="font-semibold text-slate-900 truncate">
                          {entry.materialName}
                        </p>
                        <div className="relative w-[72px] shrink-0">
                          <Input
                            type="number"
                            step="0.1"
                            min="0"
                            max="100"
                            aria-label={`${entry.materialName} percentage`}
                            value={draftVal}
                            onChange={(e) => handlePercentageChange(idx, e.target.value)}
                            onFocus={() => setFocusedCell(rowKey, "percentage")}
                            onBlur={() => handlePercentageBlur(idx)}
                            className="h-7 text-right font-mono font-semibold text-sky-800 text-xs bg-white border-slate-200 focus-visible:ring-sky-500 px-1.5 pr-4.5 rounded"
                          />
                          <span className="absolute right-1.5 top-1.5 text-[10px] font-mono text-slate-400 pointer-events-none">
                            %
                          </span>
                        </div>
                      </div>
                      <div className="text-right min-w-[74px] shrink-0">
                        <span className="font-bold text-slate-900 text-sm">
                          {Number(entry.manualKg).toLocaleString(undefined, {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </span>
                        <span className="text-[10px] text-slate-500 ml-1">kg</span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Footer Total for Manual */}
            <div className="p-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs gap-2">
              <div className="flex items-center gap-2">
                <span className="font-bold text-slate-700 uppercase tracking-wide">
                  Total Manual Target:
                </span>
                {!isReadOnly && hasMasterPctDifference && (
                  <button
                    type="button"
                    onClick={handleResetMasterPercentages}
                    className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-500 hover:text-slate-900 px-1.5 py-0.5 rounded border border-slate-200 bg-white cursor-pointer"
                    title="Reset percentages to Data Centre defaults"
                  >
                    <RotateCcw className="h-2.5 w-2.5" />
                    <span>Reset %</span>
                  </button>
                )}
              </div>
              <div className="text-right">
                <span className="font-extrabold text-sky-800 text-sm">
                  {totals.manualTotalKg.toLocaleString(undefined, {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </span>
                <span className="text-[11px] font-medium text-slate-500 ml-1">kg</span>
                <div
                  className={`text-[10px] font-semibold ${
                    pctValidation.valid ? "text-emerald-700" : "text-rose-600"
                  }`}
                >
                  Recipe: {pctValidation.totalPercentage.toFixed(1)}%
                  {!pctValidation.valid && " (must equal 100%)"}
                </div>
              </div>
            </div>
          </div>

          {/* CARD 2: MACHINE USAGE (Actual Meter / Hopper Reading) */}
          <div className="lg:col-span-4 bg-white rounded-lg border border-slate-200 shadow-sm overflow-hidden flex flex-col">
            <div className="bg-purple-50/70 border-b border-purple-100 p-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-purple-600"></span>
                <h3 className="text-xs font-bold text-purple-950 uppercase tracking-wider">
                  2. Machine Input
                </h3>
              </div>
              <span className="text-[11px] text-purple-700 font-semibold">
                Actual Meter / Hopper
              </span>
            </div>

            <div className="p-3 bg-purple-50/30 border-b border-slate-100">
              <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wide mb-1">
                Machine Total (kg)
              </label>
              <div className="relative">
                <Input
                  type="number"
                  step="0.1"
                  min="0"
                  placeholder="Distribute Total or Type Rows"
                  value={machineTotalInput}
                  onChange={(e) => handleMachineTotalChange(e.target.value)}
                  className="h-10 text-sm font-bold bg-white text-slate-900 border-purple-200 focus-visible:ring-purple-500 pr-12"
                />
                <span className="absolute right-3 top-2.5 text-xs font-bold text-slate-400">
                  kg
                </span>
              </div>
              <p className="text-[10px] text-slate-500 mt-1">
                Enter total to auto-fill by %, then adjust individual rows if machine varied.
              </p>
            </div>

            {/* Rows for Machine (Fully Editable) */}
            <div className="p-2 space-y-1.5 flex-1">
              {entries.length === 0 ? (
                <p className="text-xs text-slate-400 text-center py-6">
                  No materials configured.
                </p>
              ) : (
                entries.map((entry, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between p-1.5 rounded bg-slate-50/80 border border-slate-100 text-xs gap-2"
                  >
                    <div className="min-w-0 flex-1 pr-1">
                      <p className="font-semibold text-slate-900 truncate">
                        {entry.materialName}
                      </p>
                      <span className="text-[10px] text-purple-700 font-mono">
                        Ref: {Number(entry.percentage || 0).toFixed(1).replace(/\.0$/, "")}%
                      </span>
                    </div>
                    <div className="w-28 relative">
                      <Input
                        type="number"
                        step="0.1"
                        min="0"
                        value={entry.machineKg === 0 && !machineTotalInput ? "" : entry.machineKg}
                        onChange={(e) => handleMachineRowChange(idx, e.target.value)}
                        onFocus={() => setFocusedCell(getRawMaterialRowKey(entry, idx), "machineKg")}
                        onBlur={clearFocusedCell}
                        placeholder="0.00"
                        className="h-8 text-right font-bold text-slate-900 text-xs pr-6 bg-white border-purple-200 focus-visible:ring-purple-500"
                      />
                      <span className="absolute right-2 top-2 text-[10px] font-bold text-slate-400 pointer-events-none">
                        kg
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Footer Total for Machine */}
            <div className="p-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs">
              <span className="font-bold text-slate-700 uppercase tracking-wide">
                Total Machine Actual:
              </span>
              <div className="text-right">
                <span className="font-extrabold text-purple-800 text-sm">
                  {totals.machineTotalKg.toLocaleString(undefined, {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </span>
                <span className="text-[11px] font-medium text-slate-500 ml-1">kg</span>
              </div>
            </div>
          </div>

          {/* CARD 3: DIFFERENCE SUMMARY (Manual - Machine) */}
          <div className="lg:col-span-4 bg-white rounded-lg border border-slate-200 shadow-sm overflow-hidden flex flex-col">
            <div className="bg-emerald-50/70 border-b border-emerald-100 p-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-emerald-600"></span>
                <h3 className="text-xs font-bold text-emerald-950 uppercase tracking-wider">
                  3. Diff (Manual − Machine)
                </h3>
              </div>
              <span className="text-[11px] text-emerald-700 font-semibold">
                Variance
              </span>
            </div>

            <div className="p-3 bg-emerald-50/30 border-b border-slate-100">
              <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wide mb-1">
                Net Shift Difference
              </label>
              <div className={`h-10 px-3 rounded-md border flex items-center justify-between font-bold text-sm ${netDiffColor}`}>
                <span>{netDiffSign} kg</span>
                <Badge variant="outline" className="text-[10px] uppercase font-bold border-current">
                  {totals.diffTotalKg > 0 ? "Material Saved" : totals.diffTotalKg < 0 ? "Excess Used" : "Balanced"}
                </Badge>
              </div>
              <p className="text-[10px] text-slate-500 mt-1">
                Machine input is subtracted from manual target as configured.
              </p>
            </div>

            {/* Rows for Difference */}
            <div className="p-2 space-y-1.5 flex-1">
              {entries.length === 0 ? (
                <p className="text-xs text-slate-400 text-center py-6">
                  No materials.
                </p>
              ) : (
                entries.map((entry, idx) => {
                  const diffVal = Number(entry.diffKg.toFixed(2));
                  const sign = diffVal > 0 ? `+${diffVal}` : `${diffVal}`;
                  const rowClass =
                    diffVal > 0
                      ? "text-emerald-700 bg-emerald-50/60 border-emerald-100"
                      : diffVal < 0
                      ? "text-amber-700 bg-amber-50/60 border-amber-100"
                      : "text-slate-700 bg-slate-50/60 border-slate-100";

                  return (
                    <div
                      key={idx}
                      className={`flex items-center justify-between p-2 rounded border text-xs ${rowClass}`}
                    >
                      <div className="min-w-0 pr-2">
                        <p className="font-semibold truncate">
                          {entry.materialName}
                        </p>
                        <span className="text-[10px] opacity-75 font-mono">
                          Target: {entry.manualKg}kg | Machine: {entry.machineKg}kg
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="font-extrabold text-sm">{sign}</span>
                        <span className="text-[10px] ml-1">kg</span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Footer Total for Difference */}
            <div className="p-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs">
              <span className="font-bold text-slate-700 uppercase tracking-wide">
                Net Balance / Variance:
              </span>
              <div className="text-right">
                <span className={`font-extrabold text-sm ${totals.diffTotalKg > 0 ? "text-emerald-700" : totals.diffTotalKg < 0 ? "text-amber-700" : "text-slate-800"}`}>
                  {netDiffSign}
                </span>
                <span className="text-[11px] font-medium text-slate-500 ml-1">kg</span>
                <div className="text-[10px] text-slate-500">
                  Variance: {totals.variancePercentage}%
                </div>
              </div>
            </div>
          </div>
        </div>
        </fieldset>
      </div>

      {/* ========================================================================= */}
      {/* MOBILE VIEW: Touch-First Reconciliation & Tabbed Experience               */}
      {/* ========================================================================= */}
      <div className="block md:hidden space-y-4">
        {/* Mobile Header Bar with Live Realtime Status */}
        <div className="flex items-center justify-between gap-2 p-2 bg-white rounded-xl border border-slate-200">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-xs font-bold text-slate-800 truncate">{typeLabel} Raw Materials</span>
            {isAutoSaving ? (
              <span className="text-[10px] text-purple-600 font-semibold animate-pulse flex items-center gap-0.5">
                <Loader2 className="h-2.5 w-2.5 animate-spin" /> Saving...
              </span>
            ) : lastAutoSavedAt ? (
              <span className="text-[10px] text-slate-400">• Saved</span>
            ) : null}
          </div>
          <RealtimeSyncBadge
            isConnected={realtime.isConnected}
            lastUpdatedBy={realtime.lastUpdatedBy}
            lastUpdatedAt={realtime.lastUpdatedAt}
            lastAction={realtime.lastAction}
            isSelfUpdate={realtime.isSelfUpdate}
          />
        </div>

        {/* Mobile Bento KPI Summary */}
        <div className="grid grid-cols-3 gap-2">
          <div className="bg-sky-50 border border-sky-100 rounded-xl p-2.5 text-center">
            <span className="text-[10px] uppercase font-bold text-sky-700 tracking-wider block">Target</span>
            <div className="text-base font-extrabold text-sky-950 mt-0.5">
              {totals.manualTotalKg.toLocaleString(undefined, { maximumFractionDigits: 1 })}
            </div>
            <span className="text-[9px] text-sky-600 font-medium">kg ({totals.totalPercentage}%)</span>
          </div>

          <div className="bg-purple-50 border border-purple-100 rounded-xl p-2.5 text-center">
            <span className="text-[10px] uppercase font-bold text-purple-700 tracking-wider block">Machine</span>
            <div className="text-base font-extrabold text-purple-950 mt-0.5">
              {totals.machineTotalKg.toLocaleString(undefined, { maximumFractionDigits: 1 })}
            </div>
            <span className="text-[9px] text-purple-600 font-medium">kg</span>
          </div>

          <div className={`rounded-xl p-2.5 text-center border ${
            totals.diffTotalKg > 0
              ? "bg-emerald-50 border-emerald-200 text-emerald-950"
              : totals.diffTotalKg < 0
              ? "bg-amber-50 border-amber-200 text-amber-950"
              : "bg-slate-50 border-slate-200 text-slate-800"
          }`}>
            <span className="text-[10px] uppercase font-bold tracking-wider block opacity-75">Variance</span>
            <div className="text-base font-extrabold mt-0.5">
              {netDiffSign}
            </div>
            <span className="text-[9px] font-semibold">
              {totals.diffTotalKg > 0 ? "Saved" : totals.diffTotalKg < 0 ? "Excess" : "Balanced"}
            </span>
          </div>
        </div>

        {/* Mobile Batch Totals Control Card */}
        <fieldset disabled={isReadOnly} className="border-0 p-0 m-0 min-w-0 block space-y-4">
        <Card className="border-slate-200 shadow-xs">
          <CardContent className="p-3.5 space-y-3">
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-bold text-sky-900 mb-1 flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-sky-600 inline-block"></span>
                  Recipe Batch (kg)
                </label>
                <div className="relative">
                  <Input
                    type="number"
                    step="0.1"
                    min="0"
                    placeholder="0"
                    value={manualTotalInput}
                    onChange={(e) => handleManualTotalChange(e.target.value)}
                    className="h-9 text-xs font-bold bg-sky-50/40 border-sky-200 pr-7"
                  />
                  <span className="absolute right-2 top-2 text-[10px] font-bold text-slate-400">kg</span>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-purple-900 mb-1 flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-purple-600 inline-block"></span>
                  Machine Total (kg)
                </label>
                <div className="relative">
                  <Input
                    type="number"
                    step="0.1"
                    min="0"
                    placeholder="Auto-distribute"
                    value={machineTotalInput}
                    onChange={(e) => handleMachineTotalChange(e.target.value)}
                    className="h-9 text-xs font-bold bg-purple-50/40 border-purple-200 pr-7"
                  />
                  <span className="absolute right-2 top-2 text-[10px] font-bold text-slate-400">kg</span>
                </div>
              </div>
            </div>
            <p className="text-[10px] text-slate-500 italic">
              Entering batch total calculates recipe targets. Machine total auto-distributes or enter hopper actuals directly below.
            </p>
          </CardContent>
        </Card>

        {/* Mobile Segmented Tab Selector */}
        <div className="flex bg-slate-100 p-1 rounded-xl text-xs font-medium text-slate-600 gap-1">
          <button
            type="button"
            onClick={() => setMobileTab("reconcile")}
            className={`flex-1 py-1.5 px-2 rounded-lg text-center transition-all ${
              mobileTab === "reconcile"
                ? "bg-white text-slate-900 font-bold shadow-2xs"
                : "hover:text-slate-900"
            }`}
          >
            Reconcile
          </button>
          <button
            type="button"
            onClick={() => setMobileTab("manual")}
            className={`flex-1 py-1.5 px-2 rounded-lg text-center transition-all ${
              mobileTab === "manual"
                ? "bg-white text-sky-900 font-bold shadow-2xs"
                : "hover:text-slate-900"
            }`}
          >
            Target ({totals.manualTotalKg.toFixed(0)})
          </button>
          <button
            type="button"
            onClick={() => setMobileTab("machine")}
            className={`flex-1 py-1.5 px-2 rounded-lg text-center transition-all ${
              mobileTab === "machine"
                ? "bg-white text-purple-900 font-bold shadow-2xs"
                : "hover:text-slate-900"
            }`}
          >
            Actual ({totals.machineTotalKg.toFixed(0)})
          </button>
          <button
            type="button"
            onClick={() => setMobileTab("diff")}
            className={`flex-1 py-1.5 px-2 rounded-lg text-center transition-all ${
              mobileTab === "diff"
                ? "bg-white text-emerald-900 font-bold shadow-2xs"
                : "hover:text-slate-900"
            }`}
          >
            Variance
          </button>
        </div>

        {/* Tab 1: Reconcile (Per-Material Combined Touch Cards) */}
        {mobileTab === "reconcile" && (
          <div className="space-y-3">
            {entries.length === 0 ? (
              <div className="p-8 text-center bg-white rounded-xl border border-slate-200 text-slate-400 text-xs">
                No raw materials configured.
              </div>
            ) : (
              entries.map((entry, idx) => {
                const diffVal = Number(entry.diffKg.toFixed(2));
                const sign = diffVal > 0 ? `+${diffVal}` : `${diffVal}`;
                const diffColor =
                  diffVal > 0
                    ? "text-emerald-700 bg-emerald-50 border-emerald-200"
                    : diffVal < 0
                    ? "text-amber-700 bg-amber-50 border-amber-200"
                    : "text-slate-700 bg-slate-50 border-slate-200";

                return (
                  <Card key={idx} className="border-slate-200 shadow-2xs overflow-hidden">
                    <div className="bg-slate-50/80 px-3.5 py-2 border-b border-slate-100 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-5 h-5 rounded-md bg-purple-100 text-purple-700 text-[10px] font-bold flex items-center justify-center shrink-0">
                          {idx + 1}
                        </span>
                        <h4 className="font-bold text-xs text-slate-900 truncate">
                          {entry.materialName}
                        </h4>
                      </div>
                      <div className="relative w-[68px] shrink-0">
                        <Input
                          type="number"
                          step="0.1"
                          min="0"
                          max="100"
                          value={
                            percentageDrafts[getRawMaterialRowKey(entry, idx)] ??
                            String(Number(entry.percentage ?? 0))
                          }
                          onChange={(e) => handlePercentageChange(idx, e.target.value)}
                          onFocus={() => setFocusedCell(getRawMaterialRowKey(entry, idx), "percentage")}
                          onBlur={() => handlePercentageBlur(idx)}
                          className="h-6 text-right font-mono font-semibold text-purple-700 text-[11px] bg-white border-purple-200 px-1.5 pr-4 rounded"
                        />
                        <span className="absolute right-1.5 top-1 text-[10px] font-mono text-slate-400 pointer-events-none">%</span>
                      </div>
                    </div>

                    <CardContent className="p-3 space-y-2.5">
                      <div className="grid grid-cols-3 gap-2 items-center">
                        {/* Target */}
                        <div className="bg-sky-50/60 p-2 rounded-lg border border-sky-100">
                          <span className="text-[9px] uppercase font-bold text-sky-700 block">Target</span>
                          <span className="text-xs font-extrabold text-sky-950">
                            {Number(entry.manualKg).toFixed(1)} <span className="text-[9px] font-normal text-slate-500">kg</span>
                          </span>
                        </div>

                        {/* Machine Input */}
                        <div>
                          <label className="text-[9px] uppercase font-bold text-purple-700 block mb-0.5">Machine Actual</label>
                          <div className="relative">
                            <Input
                              type="number"
                              step="0.1"
                              min="0"
                              value={entry.machineKg === 0 && !machineTotalInput ? "" : entry.machineKg}
                              onChange={(e) => handleMachineRowChange(idx, e.target.value)}
                              onFocus={() => setFocusedCell(getRawMaterialRowKey(entry, idx), "machineKg")}
                              onBlur={clearFocusedCell}
                              placeholder="0.0"
                              className="h-8 text-right font-bold text-xs pr-6 border-purple-200 bg-purple-50/20 focus-visible:ring-purple-500"
                            />
                            <span className="absolute right-1.5 top-2 text-[9px] font-bold text-slate-400 pointer-events-none">kg</span>
                          </div>
                        </div>

                        {/* Variance */}
                        <div className={`p-2 rounded-lg border text-right ${diffColor}`}>
                          <span className="text-[9px] uppercase font-bold block opacity-75">Variance</span>
                          <span className="text-xs font-extrabold">
                            {sign} <span className="text-[9px] font-normal">kg</span>
                          </span>
                        </div>
                      </div>

                      {/* Material Note / Remark */}
                      <Input
                        placeholder="Material remarks (lot, grade, hopper note)..."
                        value={entry.remarks || ""}
                        onChange={(e) => handleRemarksChange(idx, e.target.value)}
                        onFocus={() => setFocusedCell(getRawMaterialRowKey(entry, idx), "remarks")}
                        onBlur={clearFocusedCell}
                        className="h-7 text-[11px] bg-slate-50/50 border-slate-200"
                      />
                    </CardContent>
                  </Card>
                );
              })
            )}
          </div>
        )}

        {/* Tab 2: Manual Recipe Breakdown */}
        {mobileTab === "manual" && (
          <div className="space-y-2.5">
            <div className={`border rounded-xl p-3 flex items-center justify-between text-xs ${
              pctValidation.valid ? "bg-sky-50 border-sky-200" : "bg-rose-50 border-rose-200"
            }`}>
              <div>
                <span className="text-[10px] uppercase font-bold text-sky-700 block">Batch Recipe Total</span>
                <span className="text-sm font-extrabold text-sky-950">{totals.manualTotalKg.toFixed(2)} kg</span>
              </div>
              <Badge
                variant="outline"
                className={`font-bold ${
                  pctValidation.valid
                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                    : "bg-rose-100 text-rose-700 border-rose-300"
                }`}
              >
                Formula: {pctValidation.totalPercentage.toFixed(1)}%
              </Badge>
            </div>

            {entries.map((entry, idx) => {
              const rowKey = getRawMaterialRowKey(entry, idx);
              return (
                <div key={idx} className="bg-white p-3 rounded-xl border border-slate-200 flex items-center justify-between text-xs gap-2">
                  <h4 className="font-semibold text-slate-900 truncate flex-1">{entry.materialName}</h4>
                  <div className="relative w-[70px] shrink-0">
                    <Input
                      type="number"
                      step="0.1"
                      min="0"
                      max="100"
                      value={percentageDrafts[rowKey] ?? String(Number(entry.percentage ?? 0))}
                      onChange={(e) => handlePercentageChange(idx, e.target.value)}
                      onFocus={() => setFocusedCell(rowKey, "percentage")}
                      onBlur={() => handlePercentageBlur(idx)}
                      className="h-7 text-right font-mono font-semibold text-sky-800 text-xs bg-slate-50 border-slate-200 px-1.5 pr-4 rounded"
                    />
                    <span className="absolute right-1.5 top-1.5 text-[10px] font-mono text-slate-400 pointer-events-none">%</span>
                  </div>
                  <div className="text-right min-w-[66px]">
                    <span className="text-sm font-bold text-slate-900">{Number(entry.manualKg).toFixed(2)}</span>
                    <span className="text-[10px] text-slate-500 ml-1">kg</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Tab 3: Machine Hopper Readings */}
        {mobileTab === "machine" && (
          <div className="space-y-2.5">
            <div className="bg-purple-50 border border-purple-200 rounded-xl p-3 flex items-center justify-between text-xs">
              <div>
                <span className="text-[10px] uppercase font-bold text-purple-700 block">Total Hopper Actual</span>
                <span className="text-sm font-extrabold text-purple-950">{totals.machineTotalKg.toFixed(2)} kg</span>
              </div>
              <span className="text-[10px] text-purple-700 font-medium">Meter Sum</span>
            </div>

            {entries.map((entry, idx) => (
              <div key={idx} className="bg-white p-3 rounded-xl border border-slate-200 flex items-center justify-between text-xs gap-3">
                <div className="flex-1 min-w-0">
                  <h4 className="font-semibold text-slate-900 truncate">{entry.materialName}</h4>
                  <span className="text-[10px] text-purple-700">Ref: {entry.percentage}%</span>
                </div>
                <div className="w-28 relative">
                  <Input
                    type="number"
                    step="0.1"
                    min="0"
                    value={entry.machineKg === 0 && !machineTotalInput ? "" : entry.machineKg}
                    onChange={(e) => handleMachineRowChange(idx, e.target.value)}
                    onFocus={() => setFocusedCell(getRawMaterialRowKey(entry, idx), "machineKg")}
                    onBlur={clearFocusedCell}
                    placeholder="0.00"
                    className="h-8 text-right font-bold text-slate-900 text-xs pr-6 bg-purple-50/20 border-purple-200"
                  />
                  <span className="absolute right-2 top-2 text-[10px] font-bold text-slate-400 pointer-events-none">kg</span>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Tab 4: Variance Details */}
        {mobileTab === "diff" && (
          <div className="space-y-2.5">
            <div className={`p-3 rounded-xl border flex items-center justify-between text-xs ${netDiffColor}`}>
              <div>
                <span className="text-[10px] uppercase font-bold block opacity-75">Net Shift Difference</span>
                <span className="text-base font-extrabold">{netDiffSign} kg</span>
              </div>
              <Badge variant="outline" className="border-current uppercase font-bold text-[10px]">
                {totals.diffTotalKg > 0 ? "Saved" : totals.diffTotalKg < 0 ? "Excess Used" : "Balanced"}
              </Badge>
            </div>

            {entries.map((entry, idx) => {
              const diffVal = Number(entry.diffKg.toFixed(2));
              const sign = diffVal > 0 ? `+${diffVal}` : `${diffVal}`;
              return (
                <div key={idx} className="bg-white p-3 rounded-xl border border-slate-200 flex items-center justify-between text-xs">
                  <div>
                    <h4 className="font-semibold text-slate-900">{entry.materialName}</h4>
                    <span className="text-[10px] text-slate-500">
                      Target: {entry.manualKg} kg | Actual: {entry.machineKg} kg
                    </span>
                  </div>
                  <div className="text-right">
                    <span className={`text-sm font-extrabold ${diffVal > 0 ? "text-emerald-700" : diffVal < 0 ? "text-amber-700" : "text-slate-800"}`}>
                      {sign}
                    </span>
                    <span className="text-[10px] text-slate-500 ml-1">kg</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        </fieldset>

        {/* Mobile Action Controls */}
        <div className="pt-2 space-y-2">
          {!pctValidation.valid && entries.length > 0 && (
            <div className="px-3 py-2 rounded-xl border border-rose-200 bg-rose-50 text-rose-700 text-xs font-medium flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>Total recipe must equal 100% (currently {pctValidation.totalPercentage.toFixed(1)}%).</span>
            </div>
          )}
          {!isReadOnly && (
            <Button
              onClick={() => handleSave("SUBMITTED")}
              disabled={isPending || isLoading || !canProceedWithRecipe}
              className="w-full h-11 text-xs font-bold bg-sky-600 hover:bg-sky-700 text-white shadow-xs rounded-xl flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
              Submit Lamination RM Report
            </Button>
          )}

          <Button
            variant="outline"
            onClick={() => setIsPrintModalOpen(true)}
            disabled={!canProceedWithRecipe}
            className="w-full h-10 text-xs font-semibold border-slate-200 rounded-xl text-sky-700"
          >
            <Printer className="h-4 w-4 mr-1.5" />
            Print
          </Button>
        </div>
      </div>

      {/* Printable Preview Modal */}
      <RawMaterialPrintModal
        isOpen={isPrintModalOpen}
        onClose={() => setIsPrintModalOpen(false)}
        reportData={currentReportData}
      />
    </div>
  );
}
