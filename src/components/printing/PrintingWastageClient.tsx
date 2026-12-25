"use client";

import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { format } from "date-fns";
import { toast } from "sonner";
import {
  Trash2,
  Printer,
  Scale,
  Calendar,
  Clock,
  User,
  FileCheck,
  TrendingDown,
  Layers,
  AlertCircle,
  CheckCircle2,
  Loader2,
} from "lucide-react";
import {
  PrintingWastageReportData,
  calculatePrintingWastage,
} from "@/lib/printing/printing-types";
import dynamic from "next/dynamic";
import { UniversalPersonnelInput } from "@/components/ui/UniversalPersonnelInput";
import { useProductionRealtime } from "@/hooks/useProductionRealtime";
import { RealtimeSyncBadge } from "@/components/production/RealtimeSyncBadge";
import { AutoSaveStatusPill } from "@/components/production/AutoSaveStatusPill";
import { useDebouncedAutoSave } from "@/hooks/useDebouncedAutoSave";
import { useModulePermissions } from "@/components/providers/PermissionsProvider";

const PrintingWastagePrintModal = dynamic(
  () => import("./PrintingWastagePrintModal").then((m) => m.PrintingWastagePrintModal),
  { ssr: false }
);

const SHIFTS = ["Day Shift", "Night Shift", "General Shift"];

export function PrintingWastageClient() {
  const { canWrite } = useModulePermissions(["PRINTING", "PRODUCTION"]);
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

  // Base production numbers (auto-pulled from Daily Production)
  const [totalProductionKg, setTotalProductionKg] = useState<number>(0);
  const [totalProductionMtrs, setTotalProductionMtrs] = useState<number>(0);

  // Wastage inputs (in kg)
  const [laminationFabricWasteKg, setLaminationFabricWasteKg] = useState<string>("");
  const [printFabricWasteKg, setPrintFabricWasteKg] = useState<string>("");

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [printModalOpen, setPrintModalOpen] = useState(false);

  const isInitialLoadRef = useRef<boolean>(true);
  const lastUserEditTimeRef = useRef<number>(0);

  // Google Docs Concurrent Sync & Focus Refs
  const lastSavedPayloadRef = useRef<string>("");
  const hasUnsavedLocalEditsRef = useRef<boolean>(false);
  const activeFocusedFieldRef = useRef<string | null>(null);

  // Live calculations
  const calc = useMemo(() => {
    return calculatePrintingWastage(
      totalProductionKg,
      parseFloat(laminationFabricWasteKg) || 0,
      parseFloat(printFabricWasteKg) || 0
    );
  }, [totalProductionKg, laminationFabricWasteKg, printFabricWasteKg]);

  const latestStateRef = useRef({
    date,
    shiftName,
    machineNo,
    operatorName,
    supervisorName,
    totalProductionMtrs,
    totalProductionKg,
    laminationFabricWasteKg,
    printFabricWasteKg,
    calc,
    status,
    remarks,
  });
  latestStateRef.current = {
    date,
    shiftName,
    machineNo,
    operatorName,
    supervisorName,
    totalProductionMtrs,
    totalProductionKg,
    laminationFabricWasteKg,
    printFabricWasteKg,
    calc,
    status,
    remarks,
  };

  const realtimeClientIdRef = useRef<string | undefined>(undefined);
  const broadcastSyncRef = useRef<((payload: any) => void) | null>(null);
  const markLocalEditRef = useRef<(() => void) | null>(null);

  const autoSave = useDebouncedAutoSave({
    delayMs: 1000,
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

      const hasAnyData =
        Boolean(current.laminationFabricWasteKg) ||
        Boolean(current.printFabricWasteKg) ||
        Boolean(current.remarks.trim()) ||
        Boolean(current.operatorName.trim()) ||
        Boolean(current.supervisorName.trim()) ||
        current.totalProductionKg > 0;

      if (!hasAnyData) return "skipped";

      const newStatus = current.status === "SUBMITTED" ? "SUBMITTED" : "DRAFT";
      const serialized = JSON.stringify({
        operatorName: current.operatorName,
        supervisorName: current.supervisorName,
        totalProductionKg: current.totalProductionKg,
        laminationFabricWasteKg: current.laminationFabricWasteKg,
        printFabricWasteKg: current.printFabricWasteKg,
        remarks: current.remarks.trim(),
        status: newStatus,
      });

      if (serialized === lastSavedPayloadRef.current) {
        hasUnsavedLocalEditsRef.current = false;
        return "skipped";
      }

      const payload: PrintingWastageReportData & { clientId?: string } = {
        date: current.date,
        shiftName: current.shiftName,
        machineNo: current.machineNo,
        operatorName: current.operatorName.trim() || undefined,
        supervisorName: current.supervisorName.trim() || undefined,
        totalProductionMtrs: current.totalProductionMtrs,
        totalProductionKg: current.totalProductionKg,
        laminationFabricWasteKg: parseFloat(current.laminationFabricWasteKg) || 0,
        laminationFabricWastePct: current.calc.laminationFabricWastePct,
        printFabricWasteKg: parseFloat(current.printFabricWasteKg) || 0,
        printFabricWastePct: current.calc.printFabricWastePct,
        totalWastageKg: current.calc.totalWastageKg,
        totalWastagePct: current.calc.totalWastagePct,
        status: newStatus,
        remarks: current.remarks.trim() || undefined,
        clientId: realtimeClientIdRef.current,
      };

      const bodyStr = JSON.stringify(payload);
      const res = await fetch("/api/production/printing/wastage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: bodyStr,
        keepalive: keepalive && bodyStr.length <= 60000,
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `Failed to save wastage report (HTTP ${res.status})`);
      }

      lastSavedPayloadRef.current = serialized;
      hasUnsavedLocalEditsRef.current = false;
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

  // Fetch Report for Date & Shift
  const loadReport = useCallback(async (silent: boolean = false) => {
    if (!date || !shiftName) return;
    if (!silent) {
      setLoading(true);
      isInitialLoadRef.current = true;
    }
    try {
      const res = await fetch(
        `/api/production/printing/wastage?date=${date}&shiftName=${encodeURIComponent(shiftName)}&machineNo=${encodeURIComponent(machineNo)}`
      );
      if (!res.ok) throw new Error("Failed to load wastage report");
      const data = await res.json();

      if (data.report) {
        const rep = data.report;
        if (activeFocusedFieldRef.current !== "operatorName") setOperatorName(rep.operatorName || "");
        if (activeFocusedFieldRef.current !== "supervisorName") setSupervisorName(rep.supervisorName || "");
        setStatus(rep.status || "DRAFT");
        if (activeFocusedFieldRef.current !== "remarks") setRemarks(rep.remarks || "");
        setTotalProductionKg(rep.totalProductionKg || data.dailyReportTotals?.totalProductionKg || 0);
        setTotalProductionMtrs(rep.totalProductionMtrs || data.dailyReportTotals?.totalProductionMtrs || 0);
        if (activeFocusedFieldRef.current !== "laminationFabricWasteKg") {
          setLaminationFabricWasteKg(rep.laminationFabricWasteKg ? String(rep.laminationFabricWasteKg) : "");
        }
        if (activeFocusedFieldRef.current !== "printFabricWasteKg") {
          setPrintFabricWasteKg(rep.printFabricWasteKg ? String(rep.printFabricWasteKg) : "");
        }
        autoSaveResetRef.current(rep.updatedAt ? new Date(rep.updatedAt) : new Date());
        lastSavedPayloadRef.current = JSON.stringify({
          operatorName: rep.operatorName || "",
          supervisorName: rep.supervisorName || "",
          totalProductionKg: rep.totalProductionKg || data.dailyReportTotals?.totalProductionKg || 0,
          laminationFabricWasteKg: rep.laminationFabricWasteKg ? String(rep.laminationFabricWasteKg) : "",
          printFabricWasteKg: rep.printFabricWasteKg ? String(rep.printFabricWasteKg) : "",
          remarks: rep.remarks || "",
          status: rep.status || "DRAFT",
        });
      } else {
        if (!hasUnsavedLocalEditsRef.current) {
          // Auto-resolve base production from Daily Report
          if (data.dailyReportTotals) {
            setTotalProductionKg(data.dailyReportTotals.totalProductionKg || 0);
            setTotalProductionMtrs(data.dailyReportTotals.totalProductionMtrs || 0);
            setOperatorName(data.dailyReportTotals.operatorName || "");
            setSupervisorName(data.dailyReportTotals.supervisorName || "");
          } else {
            setTotalProductionKg(0);
            setTotalProductionMtrs(0);
            setOperatorName("");
            setSupervisorName("");
          }
          setStatus("DRAFT");
          setRemarks("");
          setLaminationFabricWasteKg("");
          setPrintFabricWasteKg("");
          autoSaveResetRef.current(null);
        }
      }
    } catch (err) {
      if (!silent) toast.error(err instanceof Error ? err.message : "Failed to load wastage data");
    } finally {
      if (!silent) {
        setLoading(false);
        isInitialLoadRef.current = false;
      }
    }
  }, [date, shiftName, machineNo]);

  const realtime = useProductionRealtime({
    module: "printing",
    sheet: "wastage",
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
      lastSavedPayloadRef.current = "";
      hasUnsavedLocalEditsRef.current = false;
      applyChange();
    },
    [autoSave]
  );

  useEffect(() => {
    hasUnsavedLocalEditsRef.current = false;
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
      overrideLaminationWaste?: string,
      overridePrintWaste?: string,
      overrideRemarks?: string
    ) => {
      if (isReadOnly || !date || !shiftName) return;

      const currentLaminationWaste =
        overrideLaminationWaste !== undefined ? overrideLaminationWaste : laminationFabricWasteKg;
      const currentPrintWaste =
        overridePrintWaste !== undefined ? overridePrintWaste : printFabricWasteKg;
      const currentRemarks = overrideRemarks !== undefined ? overrideRemarks : remarks;

      const hasAnyData =
        Boolean(currentLaminationWaste) ||
        Boolean(currentPrintWaste) ||
        Boolean(currentRemarks.trim()) ||
        Boolean(operatorName.trim()) ||
        Boolean(supervisorName.trim());

      if (!hasAnyData && (!targetStatus || targetStatus === "DRAFT")) return;

      const newStatus = targetStatus || status;

      const serialized = JSON.stringify({
        operatorName: operatorName,
        supervisorName: supervisorName,
        totalProductionKg: totalProductionKg,
        laminationFabricWasteKg: currentLaminationWaste,
        printFabricWasteKg: currentPrintWaste,
        remarks: currentRemarks.trim(),
        status: newStatus,
      });

      if (silent && serialized === lastSavedPayloadRef.current) return;

      if (!silent) setSaving(true);

      try {
        const payload: PrintingWastageReportData & { clientId?: string } = {
          date,
          shiftName,
          machineNo,
          operatorName: operatorName.trim() || undefined,
          supervisorName: supervisorName.trim() || undefined,
          totalProductionMtrs,
          totalProductionKg,
          laminationFabricWasteKg: parseFloat(currentLaminationWaste) || 0,
          laminationFabricWastePct: calc.laminationFabricWastePct,
          printFabricWasteKg: parseFloat(currentPrintWaste) || 0,
          printFabricWastePct: calc.printFabricWastePct,
          totalWastageKg: calc.totalWastageKg,
          totalWastagePct: calc.totalWastagePct,
          status: newStatus,
          remarks: currentRemarks.trim() || undefined,
          clientId: realtime.clientId,
        };

        const res = await fetch("/api/production/printing/wastage", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });

        if (!res.ok) {
          const err = await res.json();
          throw new Error(err.error || "Failed to save wastage report");
        }

        setStatus(newStatus);
        lastSavedPayloadRef.current = serialized;
        hasUnsavedLocalEditsRef.current = false;
        autoSave.reset(new Date());

        broadcastSyncRef.current?.({
          action: newStatus === "SUBMITTED" ? "SUBMIT" : "SAVE",
          date,
          shift: shiftName,
        });

        if (!silent) {
          toast.success(
            newStatus === "SUBMITTED"
              ? "Printing wastage report submitted successfully!"
              : "Printing wastage report saved successfully"
          );
        }
      } catch (err) {
        console.error("Printing wastage auto-save error:", err);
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
      operatorName,
      supervisorName,
      totalProductionMtrs,
      totalProductionKg,
      laminationFabricWasteKg,
      printFabricWasteKg,
      calc,
      status,
      remarks,
      realtime.clientId,
      isReadOnly,
      autoSave,
    ]
  );

  const reportDataForPrint: PrintingWastageReportData = useMemo(() => {
    return {
      date,
      shiftName,
      machineNo,
      operatorName,
      supervisorName,
      totalProductionMtrs,
      totalProductionKg,
      laminationFabricWasteKg: parseFloat(laminationFabricWasteKg) || 0,
      laminationFabricWastePct: calc.laminationFabricWastePct,
      printFabricWasteKg: parseFloat(printFabricWasteKg) || 0,
      printFabricWastePct: calc.printFabricWastePct,
      totalWastageKg: calc.totalWastageKg,
      totalWastagePct: calc.totalWastagePct,
      status,
      remarks,
    };
  }, [
    date,
    shiftName,
    operatorName,
    supervisorName,
    totalProductionMtrs,
    totalProductionKg,
    laminationFabricWasteKg,
    printFabricWasteKg,
    calc,
    status,
    remarks,
  ]);

  return (
    <div className="space-y-5 font-sans pb-16">
      {/* Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b pb-5">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="p-2.5 rounded-xl bg-amber-500/10 text-amber-600">
              <Scale className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-3">
                <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
                  Printing Wastage Report
                </h1>
                <span
                  className={`text-xs font-semibold px-2.5 py-0.5 rounded-full border ${
                    status === "APPROVED"
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                      : status === "SUBMITTED"
                      ? "bg-blue-50 text-blue-700 border-blue-200"
                      : "bg-amber-50 text-amber-700 border-amber-200"
                  }`}
                >
                  {status}
                </span>

                {/* Auto-Save Live Status Pill */}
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

          <button
            type="button"
            onClick={() => setPrintModalOpen(true)}
            className="h-9 px-3.5 text-xs font-semibold rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 transition-colors inline-flex items-center gap-1.5 shadow-xs"
          >
            <Printer className="h-4 w-4 text-slate-500" />
            Print Report
          </button>

          {!isReadOnly && (
            <button
              type="button"
              onClick={() => handleSave("SUBMITTED", false)}
              disabled={saving || loading}
              className="h-9 px-4 text-xs font-semibold rounded-lg bg-slate-900 hover:bg-slate-800 text-white transition-colors inline-flex items-center gap-1.5 shadow-xs"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileCheck className="h-4 w-4" />}
              Submit Report
            </button>
          )}
        </div>
      </div>

      {/* Shift & Date Header Card */}
      <div className="bg-white p-4 rounded-xl border border-slate-200/80 shadow-xs">
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-6 gap-3.5 items-end">
          {/* Date */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1.5">
              <Calendar className="h-3.5 w-3.5 text-slate-400" />
              Date
            </label>
            <input
              type="date"
              value={date}
              onChange={(e) => {
                const next = e.target.value;
                void handleScopeSwitch(() => setDate(next));
              }}
              className="w-full h-9 px-3 py-1.5 text-xs border border-slate-200 rounded-md focus:ring-1 focus:ring-primary font-medium"
            />
          </div>

          {/* Shift */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 text-slate-400" />
              Shift
            </label>
            <select
              value={shiftName}
              onChange={(e) => {
                const next = e.target.value;
                void handleScopeSwitch(() => setShiftName(next));
              }}
              className="w-full h-9 px-3 py-1.5 text-xs border border-slate-200 rounded-md focus:ring-1 focus:ring-primary bg-white font-medium"
            >
              {SHIFTS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>

          {/* Machine */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1.5">
              <Printer className="h-3.5 w-3.5 text-slate-400" />
              Machine
            </label>
            <div className="grid grid-cols-2 gap-1 bg-slate-100 p-1 rounded-md border border-slate-200 h-9">
              {(["Machine-1", "Machine-2"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    if (machineNo !== m) {
                      void handleScopeSwitch(() => setMachineNo(m));
                    }
                  }}
                  className={`rounded text-[11px] font-bold transition-colors cursor-pointer ${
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

          {/* Operator Name */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1.5">
              <User className="h-3.5 w-3.5 text-slate-400" />
              Operator / Technician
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
              inputClassName="h-9"
            />
          </div>

          {/* Supervisor Name */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1.5">
              <User className="h-3.5 w-3.5 text-slate-400" />
              Supervisor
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
              inputClassName="h-9"
            />
          </div>

          {/* Status */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Status
            </label>
            <select
              value={status}
              disabled={isReadOnly}
              onChange={(e) => {
                setStatus(e.target.value as "DRAFT" | "SUBMITTED" | "APPROVED");
                scheduleAutoSave();
              }}
              className="w-full h-9 px-3 py-1.5 text-xs border border-slate-200 rounded-md focus:ring-1 focus:ring-primary bg-white font-medium disabled:opacity-60"
            >
              <option value="DRAFT">Draft</option>
              <option value="SUBMITTED">Submitted</option>
              <option value="APPROVED">Approved</option>
            </select>
          </div>
        </div>

        {/* Remarks and Source Indicators */}
        <div className="mt-3 pt-2.5 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 w-full sm:w-auto flex-1">
            <span className="text-slate-500 font-medium shrink-0">Remarks:</span>
            <input
              type="text"
              disabled={isReadOnly}
              placeholder="Trim scrap cause, roll core tail, or color mismatch..."
              value={remarks}
              onChange={(e) => {
                setRemarks(e.target.value);
                scheduleAutoSave();
              }}
              onFocus={() => {
                activeFocusedFieldRef.current = "remarks";
              }}
              onBlur={() => {
                activeFocusedFieldRef.current = null;
              }}
              className="h-8 text-xs bg-slate-50/50 w-full rounded-md border border-slate-200 px-3 disabled:opacity-60"
            />
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="flex items-center gap-1.5 text-[11px]">
              <span className="text-slate-400">Daily Production Net Wt:</span>
              {totalProductionKg > 0 ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                  <CheckCircle2 className="h-2.5 w-2.5" /> Synced ({totalProductionKg.toLocaleString()} kg)
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-bold">
                  <AlertCircle className="h-2.5 w-2.5" /> Not Found / 0 kg
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* KPI Metric Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-amber-800 uppercase tracking-wider">
              1. Lamination Fabric Waste
            </p>
            <h3 className="text-2xl font-extrabold text-slate-900 mt-0.5">
              {(parseFloat(laminationFabricWasteKg) || 0).toFixed(2)}{" "}
              <span className="text-xs font-semibold text-slate-400">kg</span>
            </h3>
            <p className="text-xs font-bold text-amber-700 mt-1">
              {calc.laminationFabricWastePct.toFixed(2)}%{" "}
              <span className="text-[11px] font-normal text-slate-500">
                of base production ({totalProductionKg.toLocaleString()} kg)
              </span>
            </p>
          </div>
          <div className="h-10 w-10 rounded-full bg-amber-50 text-amber-600 flex items-center justify-center">
            <Layers className="h-5 w-5" />
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-purple-800 uppercase tracking-wider">
              2. Print Fabric Waste
            </p>
            <h3 className="text-2xl font-extrabold text-slate-900 mt-0.5">
              {(parseFloat(printFabricWasteKg) || 0).toFixed(2)}{" "}
              <span className="text-xs font-semibold text-slate-400">kg</span>
            </h3>
            <p className="text-xs font-bold text-purple-700 mt-1">
              {calc.printFabricWastePct.toFixed(2)}%{" "}
              <span className="text-[11px] font-normal text-slate-500">
                of base production ({totalProductionKg.toLocaleString()} kg)
              </span>
            </p>
          </div>
          <div className="h-10 w-10 rounded-full bg-purple-50 text-purple-600 flex items-center justify-center">
            <TrendingDown className="h-5 w-5" />
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-rose-800 uppercase tracking-wider">
              Total Shift Wastage
            </p>
            <h3 className="text-2xl font-extrabold text-slate-900 mt-0.5">
              {calc.totalWastageKg.toFixed(2)}{" "}
              <span className="text-xs font-semibold text-slate-400">kg</span>
            </h3>
            <p className="text-xs font-bold text-rose-600 mt-1">
              {calc.totalWastagePct.toFixed(2)}%{" "}
              <span className="text-[11px] font-normal text-slate-500">
                {calc.totalWastagePct <= 1.8
                  ? "(Optimal ≤ 1.8%)"
                  : calc.totalWastagePct <= 3.0
                  ? "(Monitor 1.8% – 3.0%)"
                  : "(Limit Exceeded > 3.0%)"}
              </span>
            </p>
          </div>
          <div className="h-10 w-10 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center">
            <Trash2 className="h-5 w-5" />
          </div>
        </div>
      </div>

      {/* Main Wastage Table (Desktop: hidden md:block) */}
      <div className="hidden md:block bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-3 bg-slate-50/70 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-amber-500"></span>
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
              Shift Wastage Breakdown & Percentage Calculations
            </h3>
          </div>
          <span className="text-[11px] text-slate-500">
            Formula: (Wastage kg ÷ Base Production {totalProductionKg.toLocaleString()} kg) × 100
          </span>
        </div>

        <div className="overflow-x-auto">
          <fieldset disabled={isReadOnly} className="border-0 p-0 m-0 min-w-0 block">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-100/60 border-b border-slate-200 text-slate-700 text-[11px] font-semibold uppercase tracking-wider">
                <th className="py-3 px-4 w-12 text-center">S.No.</th>
                <th className="py-3 px-4 w-48">Wastage Type</th>
                <th className="py-3 px-4">Base Input Material (Source)</th>
                <th className="py-3 px-4 w-44 text-right">Base Qty (kg)</th>
                <th className="py-3 px-4 w-44 text-right">Wastage Qty (kg)</th>
                <th className="py-3 px-4 w-36 text-right">Wastage %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs text-slate-800">
              {/* ROW 1: LAMINATION FABRIC WASTE */}
              <tr className="hover:bg-slate-50/60 transition-colors">
                <td className="py-3.5 px-4 text-center font-medium text-slate-500">1</td>
                <td className="py-3.5 px-4 font-bold text-amber-900">
                  <div className="flex items-center gap-1.5">
                    <span className="h-1.5 w-1.5 rounded-full bg-amber-500"></span>
                    Lamination Fabric Waste
                  </div>
                </td>
                <td className="py-3.5 px-4 text-slate-600">
                  <div className="font-medium text-slate-900">
                    Daily Production Total Net Weight
                  </div>
                  <span className="text-[10px] text-slate-400">
                    Auto-synced from shift daily production report
                  </span>
                </td>
                <td className="py-3.5 px-4 text-right">
                  <div className="relative inline-block w-36">
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      value={totalProductionKg}
                      onChange={(e) => {
                        setTotalProductionKg(parseFloat(e.target.value) || 0);
                        scheduleAutoSave();
                      }}
                      placeholder="0.00"
                      className="w-full h-8 px-3 text-right font-bold text-xs pr-6 bg-slate-50 border border-slate-200 rounded-md focus:ring-1 focus:ring-primary"
                    />
                    <span className="absolute right-2 top-2 text-[10px] font-bold text-slate-400 pointer-events-none">
                      kg
                    </span>
                  </div>
                </td>
                <td className="py-3.5 px-4 text-right">
                  <div className="relative inline-block w-36">
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={laminationFabricWasteKg}
                      onChange={(e) => {
                        setLaminationFabricWasteKg(e.target.value);
                        scheduleAutoSave();
                      }}
                      onFocus={() => {
                        activeFocusedFieldRef.current = "laminationFabricWasteKg";
                      }}
                      onBlur={() => {
                        activeFocusedFieldRef.current = null;
                      }}
                      placeholder="Enter kg"
                      className="w-full h-8 px-3 text-right font-bold text-xs pr-6 bg-amber-50/40 border border-amber-300 rounded-md focus:ring-1 focus:ring-amber-500 text-amber-950"
                    />
                    <span className="absolute right-2 top-2 text-[10px] font-bold text-slate-400 pointer-events-none">
                      kg
                    </span>
                  </div>
                </td>
                <td className="py-3.5 px-4 text-right font-extrabold text-sm text-amber-700">
                  {calc.laminationFabricWastePct.toFixed(2)}%
                </td>
              </tr>

              {/* ROW 2: PRINT FABRIC WASTE */}
              <tr className="hover:bg-slate-50/60 transition-colors">
                <td className="py-3.5 px-4 text-center font-medium text-slate-500">2</td>
                <td className="py-3.5 px-4 font-bold text-purple-900">
                  <div className="flex items-center gap-1.5">
                    <span className="h-1.5 w-1.5 rounded-full bg-purple-500"></span>
                    Print Fabric Waste
                  </div>
                </td>
                <td className="py-3.5 px-4 text-slate-600">
                  <div className="font-medium text-slate-900">
                    Daily Production Total Net Weight
                  </div>
                  <span className="text-[10px] text-slate-400">
                    Auto-synced from shift daily production report
                  </span>
                </td>
                <td className="py-3.5 px-4 text-right">
                  <div className="relative inline-block w-36">
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      value={totalProductionKg}
                      onChange={(e) => {
                        setTotalProductionKg(parseFloat(e.target.value) || 0);
                        scheduleAutoSave();
                      }}
                      placeholder="0.00"
                      className="w-full h-8 px-3 text-right font-bold text-xs pr-6 bg-slate-50 border border-slate-200 rounded-md focus:ring-1 focus:ring-primary"
                    />
                    <span className="absolute right-2 top-2 text-[10px] font-bold text-slate-400 pointer-events-none">
                      kg
                    </span>
                  </div>
                </td>
                <td className="py-3.5 px-4 text-right">
                  <div className="relative inline-block w-36">
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={printFabricWasteKg}
                      onChange={(e) => {
                        setPrintFabricWasteKg(e.target.value);
                        scheduleAutoSave();
                      }}
                      onFocus={() => {
                        activeFocusedFieldRef.current = "printFabricWasteKg";
                      }}
                      onBlur={() => {
                        activeFocusedFieldRef.current = null;
                      }}
                      placeholder="Enter kg"
                      className="w-full h-8 px-3 text-right font-bold text-xs pr-6 bg-purple-50/40 border border-purple-300 rounded-md focus:ring-1 focus:ring-purple-500 text-purple-950"
                    />
                    <span className="absolute right-2 top-2 text-[10px] font-bold text-slate-400 pointer-events-none">
                      kg
                    </span>
                  </div>
                </td>
                <td className="py-3.5 px-4 text-right font-extrabold text-sm text-purple-700">
                  {calc.printFabricWastePct.toFixed(2)}%
                </td>
              </tr>
            </tbody>

            {/* TOTALS FOOTER */}
            <tfoot>
              <tr className="bg-slate-50 font-bold border-t-2 border-slate-300 text-slate-900 text-xs">
                <td colSpan={3} className="py-3 px-4 text-right uppercase tracking-wider">
                  Combined Shift Total:
                </td>
                <td className="py-3 px-4 text-right font-mono font-bold text-slate-800">
                  {totalProductionKg.toLocaleString()} kg
                </td>
                <td className="py-3 px-4 text-right font-mono font-black text-rose-700">
                  {calc.totalWastageKg.toFixed(2)} kg
                </td>
                <td className="py-3 px-4 text-right font-mono font-black text-rose-700 text-sm">
                  {calc.totalWastagePct.toFixed(2)}%
                </td>
              </tr>
            </tfoot>
          </table>
          </fieldset>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* MOBILE-RESPONSIVE TOUCH VIEW (<md) - ZERO DESKTOP REGRESSION */}
      {/* ========================================================================= */}
      <div className="block md:hidden space-y-4">
        <fieldset disabled={isReadOnly} className="space-y-4 border-0 p-0 m-0 min-w-0 block">
        {/* CARD 1: LAMINATION FABRIC WASTE */}
        <div className="bg-white rounded-xl border border-slate-200/90 shadow-2xs overflow-hidden">
          <div className="bg-amber-50/80 px-3.5 py-2.5 border-b border-amber-100 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="p-1 rounded-md bg-amber-100 text-amber-700">
                <Layers className="w-4 h-4" />
              </div>
              <h3 className="text-xs font-bold text-amber-950">
                1. Lamination Fabric Waste
              </h3>
            </div>
            <span className="text-xs font-extrabold px-2.5 py-0.5 rounded-full bg-amber-100/80 text-amber-800 border border-amber-200">
              {calc.laminationFabricWastePct.toFixed(2)}%
            </span>
          </div>

          <div className="p-3.5 space-y-3">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] font-semibold text-slate-600">
                  Base Production Net Weight
                </label>
                {totalProductionKg > 0 ? (
                  <span className="text-[10px] text-emerald-600 font-bold flex items-center gap-1">
                    <CheckCircle2 className="w-2.5 h-2.5" /> Synced
                  </span>
                ) : (
                  <span className="text-[10px] text-amber-600 font-medium">Manual</span>
                )}
              </div>
              <div className="relative">
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  value={totalProductionKg}
                  onChange={(e) => {
                    setTotalProductionKg(parseFloat(e.target.value) || 0);
                    scheduleAutoSave();
                  }}
                  placeholder="0.00"
                  className="w-full h-9 px-3 text-xs font-bold text-slate-900 pr-7 bg-slate-50 border border-slate-200 rounded-lg focus:ring-1 focus:ring-primary"
                />
                <span className="absolute right-2.5 top-2.5 text-[10px] font-bold text-slate-400 pointer-events-none">
                  kg
                </span>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-amber-900 mb-1">
                Lamination Fabric Waste Weight
              </label>
              <div className="relative">
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={laminationFabricWasteKg}
                  onChange={(e) => {
                    setLaminationFabricWasteKg(e.target.value);
                    scheduleAutoSave();
                  }}
                  onFocus={() => {
                    activeFocusedFieldRef.current = "laminationFabricWasteKg";
                  }}
                  onBlur={() => {
                    activeFocusedFieldRef.current = null;
                  }}
                  placeholder="Enter wastage kg"
                  className="w-full h-10 px-3 text-sm font-extrabold text-amber-950 pr-7 bg-amber-50/40 border border-amber-300 rounded-lg focus:ring-1 focus:ring-amber-500"
                />
                <span className="absolute right-2.5 top-2.5 text-xs font-bold text-amber-600 pointer-events-none">
                  kg
                </span>
              </div>
            </div>

            <div className="p-2 rounded-lg bg-amber-50/40 border border-amber-100 flex items-center justify-between text-xs">
              <span className="text-slate-500 text-[11px]">Calculated Scrap Ratio:</span>
              <span className="font-extrabold text-amber-800 text-sm">
                {calc.laminationFabricWastePct.toFixed(2)}%
              </span>
            </div>
          </div>
        </div>

        {/* CARD 2: PRINT FABRIC WASTE */}
        <div className="bg-white rounded-xl border border-slate-200/90 shadow-2xs overflow-hidden">
          <div className="bg-purple-50/80 px-3.5 py-2.5 border-b border-purple-100 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="p-1 rounded-md bg-purple-100 text-purple-700">
                <TrendingDown className="w-4 h-4" />
              </div>
              <h3 className="text-xs font-bold text-purple-950">
                2. Print Fabric Waste
              </h3>
            </div>
            <span className="text-xs font-extrabold px-2.5 py-0.5 rounded-full bg-purple-100/80 text-purple-800 border border-purple-200">
              {calc.printFabricWastePct.toFixed(2)}%
            </span>
          </div>

          <div className="p-3.5 space-y-3">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] font-semibold text-slate-600">
                  Base Production Net Weight
                </label>
                {totalProductionKg > 0 ? (
                  <span className="text-[10px] text-emerald-600 font-bold flex items-center gap-1">
                    <CheckCircle2 className="w-2.5 h-2.5" /> Synced
                  </span>
                ) : (
                  <span className="text-[10px] text-amber-600 font-medium">Manual</span>
                )}
              </div>
              <div className="relative">
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  value={totalProductionKg}
                  onChange={(e) => {
                    setTotalProductionKg(parseFloat(e.target.value) || 0);
                    scheduleAutoSave();
                  }}
                  placeholder="0.00"
                  className="w-full h-9 px-3 text-xs font-bold text-slate-900 pr-7 bg-slate-50 border border-slate-200 rounded-lg focus:ring-1 focus:ring-primary"
                />
                <span className="absolute right-2.5 top-2.5 text-[10px] font-bold text-slate-400 pointer-events-none">
                  kg
                </span>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-purple-900 mb-1">
                Print Fabric Waste Weight
              </label>
              <div className="relative">
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={printFabricWasteKg}
                  onChange={(e) => {
                    setPrintFabricWasteKg(e.target.value);
                    scheduleAutoSave();
                  }}
                  onFocus={() => {
                    activeFocusedFieldRef.current = "printFabricWasteKg";
                  }}
                  onBlur={() => {
                    activeFocusedFieldRef.current = null;
                  }}
                  placeholder="Enter wastage kg"
                  className="w-full h-10 px-3 text-sm font-extrabold text-purple-950 pr-7 bg-purple-50/40 border border-purple-300 rounded-lg focus:ring-1 focus:ring-purple-500"
                />
                <span className="absolute right-2.5 top-2.5 text-xs font-bold text-purple-600 pointer-events-none">
                  kg
                </span>
              </div>
            </div>

            <div className="p-2 rounded-lg bg-purple-50/40 border border-purple-100 flex items-center justify-between text-xs">
              <span className="text-slate-500 text-[11px]">Calculated Scrap Ratio:</span>
              <span className="font-extrabold text-purple-800 text-sm">
                {calc.printFabricWastePct.toFixed(2)}%
              </span>
            </div>
          </div>
        </div>

        {/* COMBINED TOTAL SHIFT RECONCILIATION CARD */}
        <div className="bg-rose-50/40 rounded-xl border border-rose-200/90 shadow-2xs overflow-hidden p-3.5 space-y-2.5">
          <div className="flex items-center justify-between border-b border-rose-100 pb-2">
            <div className="flex items-center gap-1.5">
              <Trash2 className="w-4 h-4 text-rose-600" />
              <span className="text-xs font-bold text-rose-950 uppercase tracking-wide">
                Combined Shift Total Wastage
              </span>
            </div>
            <span className="text-xs font-extrabold px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-200">
              {calc.totalWastagePct.toFixed(2)}%
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="bg-white p-2.5 rounded-lg border border-rose-100">
              <span className="text-[10px] uppercase font-bold text-slate-500 block">
                Total Base Production
              </span>
              <span className="text-sm font-extrabold text-slate-900 font-mono">
                {totalProductionKg.toLocaleString()} <span className="text-[10px] font-normal text-slate-400">kg</span>
              </span>
            </div>

            <div className="bg-white p-2.5 rounded-lg border border-rose-100">
              <span className="text-[10px] uppercase font-bold text-rose-700 block">
                Total Scrap Weight
              </span>
              <span className="text-sm font-extrabold text-rose-800 font-mono">
                {calc.totalWastageKg.toFixed(2)} <span className="text-[10px] font-normal text-slate-400">kg</span>
              </span>
            </div>
          </div>

          <p className="text-[11px] text-center font-bold text-rose-700 pt-0.5">
            Shift Waste Level:{" "}
            {calc.totalWastagePct <= 1.8
              ? "Optimal (≤ 1.8%)"
              : calc.totalWastagePct <= 3.0
              ? "Moderate (1.8% – 3.0%)"
              : "Warning: High Scrap (> 3.0%)"}
          </p>
        </div>

        {/* MOBILE ACTION CONTROLS */}
        </fieldset>
        <div className="pt-2 space-y-2">
          {!isReadOnly && (
            <button
              type="button"
              onClick={() => handleSave("SUBMITTED", false)}
              disabled={saving || loading}
              className="w-full h-11 text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white rounded-xl shadow-xs flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileCheck className="h-4 w-4" />}
              Submit Printing Wastage Report
            </button>
          )}

          {autoSaveError && (
            <button
              type="button"
              onClick={() => {
                void autoSave.flush();
              }}
              className="w-full h-10 text-xs font-semibold bg-rose-50 text-rose-700 rounded-xl border border-rose-200 flex items-center justify-center gap-1.5"
            >
              Retry Auto-save
            </button>
          )}

          <div className="grid grid-cols-1 gap-2">
            <button
              type="button"
              onClick={() => setPrintModalOpen(true)}
              className="h-10 text-xs font-semibold bg-white hover:bg-slate-50 text-slate-700 rounded-xl border border-slate-200 shadow-2xs flex items-center justify-center gap-1.5 transition-colors"
            >
              <Printer className="h-3.5 w-3.5 text-slate-500" />
              Print Report
            </button>
          </div>
        </div>
      </div>

      {/* Print Preview Modal */}
      <PrintingWastagePrintModal
        open={printModalOpen}
        onOpenChange={setPrintModalOpen}
        data={reportDataForPrint}
      />
    </div>
  );
}
