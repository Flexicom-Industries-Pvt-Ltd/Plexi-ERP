"use client";

import React, { useEffect, useState, useCallback, useRef } from "react";
import { toast } from "sonner";
import {
  CheckCircle,
  Loader2,
  PackageCheck,
  AlertCircle,
  Layers,
  Scale,
  TrendingUp,
  Percent,
  ClipboardList,
  RefreshCw,
  Printer,
  ChevronDown,
  ChevronUp,
  Maximize2,
  Minimize2,
  Clock,
} from "lucide-react";
import { RecipeQualityBadge } from "./RecipeQualityBadge";
import { OperatorSelect } from "./OperatorSelect";
import dynamic from "next/dynamic";
import { useProductionRealtime } from "@/hooks/useProductionRealtime";
import { RealtimeSyncBadge } from "@/components/production/RealtimeSyncBadge";
import { AutoSaveStatusPill } from "@/components/production/AutoSaveStatusPill";
import { useDebouncedAutoSave } from "@/hooks/useDebouncedAutoSave";
import { useModulePermissions } from "@/components/providers/PermissionsProvider";
import {
  TAPE_PLANT_BREAKDOWN_REASONS,
  computeProductionGapKg,
  computeTapePlantShiftEfficiencyBreakdown,
  formatBreakdownHours,
  formatSignedKg,
} from "@/lib/tape-plant/post-production-sync";

const PostProductionPrintPreviewModal = dynamic(
  () => import("./PostProductionPrintPreviewModal").then((m) => m.PostProductionPrintPreviewModal),
  { ssr: false }
);

export interface RecipePostProductionEntry {
  id: string;
  planId?: string;
  recipeQuality: string;
  plannedProductionKg: number | string;
  originalPlannedKg?: number;
  carryoverDoneKg?: number;
  carryoverWasteKg?: number;
  productionDoneKg: number | string;
  gapKg?: number | string;
  wasteKg: number | string;
  wastePercent: number | string;
  netProductionKg?: number | string;
  remarks?: string;
  isDayNight?: boolean;
  shiftId?: string;
  shiftName?: string;
  shiftBreakdown?: {
    dayDoneKg: number;
    nightDoneKg: number;
    dayWasteKg: number;
    nightWasteKg: number;
  };
}

interface PostProductionSectionProps {
  date: string;
  shiftId: string;
  shiftName: string;
}

export function PostProductionSection({ date, shiftId, shiftName }: PostProductionSectionProps) {
  const { canWrite } = useModulePermissions(["TAPE_PLANT", "PRODUCTION"]);
  const isAllShiftView = shiftId?.toUpperCase() === "ALL";
  const [status, setStatus] = useState("SAVED");
  const isReadOnly = !canWrite || status === "APPROVED";
  const isReadOnlyRef = useRef(isReadOnly);
  isReadOnlyRef.current = isReadOnly;
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [backgroundSyncing, setBackgroundSyncing] = useState(false);
  const [saving, setSaving] = useState(false);
  const isInitialLoadedRef = useRef(false);
  const hasUnsavedLocalEditsRef = useRef(false);
  const lastSavedPayloadRef = useRef("");
  const lastUserEditTimeRef = useRef<number>(0);
  const [operatorName, setOperatorName] = useState("");
  const [operatorId, setOperatorId] = useState("");
  const [breakdownMinutes, setBreakdownMinutes] = useState<string>("0");
  const [breakdownReason, setBreakdownReason] = useState<string>("");
  const [entries, setEntries] = useState<RecipePostProductionEntry[]>([]);
  const latestStateRef = useRef({
    date,
    shiftId,
    operatorName,
    operatorId,
    breakdownMinutes,
    breakdownReason,
    entries,
    status,
  });
  latestStateRef.current = {
    date,
    shiftId,
    operatorName,
    operatorId,
    breakdownMinutes,
    breakdownReason,
    entries,
    status,
  };
  const [showPrintModal, setShowPrintModal] = useState(false);
  const [expandedRuns, setExpandedRuns] = useState<Set<number>>(new Set());
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    if (!isFullscreen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsFullscreen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isFullscreen]);

  const fetchPostProductionData = useCallback(
    async (opts?: boolean | { silent?: boolean; showSyncToast?: boolean }) => {
      if (!date || !shiftId) return;
      const showSyncToast = typeof opts === "boolean" ? opts : Boolean(opts?.showSyncToast);
      const silent = typeof opts === "boolean" ? false : Boolean(opts?.silent);

      if (!silent) {
        isInitialLoadedRef.current = false;
        if (showSyncToast) setRefreshing(true);
        else setLoading(true);
      } else {
        setBackgroundSyncing(true);
      }

      try {
        const res = await fetch(
          `/api/production/tape-plant/post-production?date=${date}&shiftId=${shiftId}&_t=${Date.now()}`,
          {
            cache: "no-store",
            headers: {
              Pragma: "no-cache",
              "Cache-Control": "no-cache",
            },
          }
        );

        if (!res.ok) throw new Error("Failed to fetch post-production");
        const data = await res.json();

        // If user started typing while a background sync was in flight, avoid clobbering unsaved input
        if (silent && (hasUnsavedLocalEditsRef.current || Date.now() - lastUserEditTimeRef.current < 2500)) {
          return;
        }

        const postProd = data.postProduction;
        const currentStatus =
          postProd?.status === "APPROVED"
            ? "APPROVED"
            : postProd?.status === "SUBMITTED"
            ? "SUBMITTED"
            : "SAVED";
        setStatus(currentStatus);
        const opName = postProd?.operatorName || "";
        const opId = postProd?.operatorId || "";
        const bdMins = Number(postProd?.breakdownMinutes) || 0;
        const bdReason = postProd?.breakdownReason || "";
        setOperatorName(opName);
        setOperatorId(opId);
        setBreakdownMinutes(bdMins > 0 ? String(bdMins) : "0");
        setBreakdownReason(bdReason);

        const loadedEntries = Array.isArray(data.entries) ? data.entries : [];
        setEntries(loadedEntries);

        lastSavedPayloadRef.current = JSON.stringify({
          date,
          shiftId,
          operatorName: opName,
          operatorId: opId,
          breakdownMinutes: bdMins,
          breakdownReason: bdReason,
          entries: loadedEntries,
          status: currentStatus,
        });

        if (loadedEntries.length > 0) {
          if (showSyncToast) {
            toast.success(`Synchronized ${loadedEntries.length} recipe(s) from planning`);
          }
        } else {
          if (showSyncToast) {
            toast.info("No planned recipes found for this shift in Planning");
          }
        }
      } catch {
        if (!silent) {
          toast.error("Failed to load post-production data");
        }
      } finally {
        if (!silent) {
          setLoading(false);
          setRefreshing(false);
        } else {
          setBackgroundSyncing(false);
        }
        isInitialLoadedRef.current = true;
      }
    },
    [date, shiftId]
  );

  const realtime = useProductionRealtime({
    module: "tape-plant",
    sheet: "post-production",
    date,
    shift: shiftId,
    onSync: (event) => {
      if (!date || !shiftId) return;
      if (event?.clientId && event.clientId === realtime.clientId) return;
      if (
        autoSave.isAutoSaving ||
        autoSave.isDirtyRef.current ||
        Date.now() - lastUserEditTimeRef.current < 2500
      ) {
        return;
      }
      fetchPostProductionData({ silent: true });
    },
  });

  const realtimeClientIdRef = useRef(realtime.clientId);
  realtimeClientIdRef.current = realtime.clientId;
  const broadcastSyncRef = useRef(realtime.broadcastSync);
  broadcastSyncRef.current = realtime.broadcastSync;
  const markLocalEditRef = useRef(realtime.markLocalEdit);
  markLocalEditRef.current = realtime.markLocalEdit;

  const autoSave = useDebouncedAutoSave({
    delayMs: 1000,
    onSave: async ({ keepalive }) => {
      const current = latestStateRef.current;
      if (
        isReadOnlyRef.current ||
        !isInitialLoadedRef.current ||
        !current.date ||
        !current.shiftId ||
        current.entries.length === 0
      ) {
        return "skipped";
      }

      const targetStatus = current.status === "SUBMITTED" ? "SUBMITTED" : "SAVED";
      const parsedBdMins = Number(current.breakdownMinutes) || 0;
      const snapshotKey = JSON.stringify({
        date: current.date,
        shiftId: current.shiftId,
        operatorName: current.operatorName,
        operatorId: current.operatorId,
        breakdownMinutes: parsedBdMins,
        breakdownReason: current.breakdownReason,
        entries: current.entries,
        status: targetStatus,
      });
      if (snapshotKey === lastSavedPayloadRef.current) return "skipped";

      const bodyStr = JSON.stringify({
        date: current.date,
        shiftId: current.shiftId,
        operatorName: current.operatorName,
        operatorId: current.operatorId,
        breakdownMinutes: parsedBdMins,
        breakdownReason: current.breakdownReason,
        entries: current.entries,
        status: targetStatus,
        clientId: realtimeClientIdRef.current,
      });

      const res = await fetch("/api/production/tape-plant/post-production", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: bodyStr,
        keepalive: keepalive && bodyStr.length <= 60000,
      });
      if (!res.ok) {
        throw new Error(`Auto-save failed (HTTP ${res.status})`);
      }

      lastSavedPayloadRef.current = snapshotKey;
      hasUnsavedLocalEditsRef.current = false;
      broadcastSyncRef.current?.({
        action: "SAVE",
        date: current.date,
        shift: current.shiftId,
      });
      return "saved";
    },
  });

  const autoSaving = autoSave.isAutoSaving;
  const lastAutoSavedAt = autoSave.lastAutoSavedAt;
  const autoSaveResetRef = useRef(autoSave.reset);

  useEffect(() => {
    autoSaveResetRef.current = autoSave.reset;
  }, [autoSave.reset]);

  const scheduleAutoSave = useCallback(() => {
    hasUnsavedLocalEditsRef.current = true;
    lastUserEditTimeRef.current = Date.now();
    markLocalEditRef.current?.();
    autoSave.markDirtyAndSchedule();
  }, [autoSave.markDirtyAndSchedule]);

  useEffect(() => {
    hasUnsavedLocalEditsRef.current = false;
    autoSaveResetRef.current(null);
    fetchPostProductionData({ silent: false });
  }, [fetchPostProductionData]);

  // Google Docs-grade catch-up when tab/browser is minimized, backgrounded, or wakes up from sleep (never blocks active UI)
  useEffect(() => {
    const handleVisibilityOrFocus = () => {
      if (
        typeof document !== "undefined" &&
        document.visibilityState === "visible" &&
        !autoSave.isAutoSaving &&
        !autoSave.isDirtyRef.current &&
        Date.now() - lastUserEditTimeRef.current >= 2500
      ) {
        fetchPostProductionData({ silent: true });
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityOrFocus);
    window.addEventListener("focus", handleVisibilityOrFocus);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
      window.removeEventListener("focus", handleVisibilityOrFocus);
    };
  }, [fetchPostProductionData, autoSave.isAutoSaving, autoSave.isDirtyRef]);

  const updateEntryField = (index: number, field: keyof RecipePostProductionEntry, value: any) => {
    setEntries((prev) => {
      const copy = [...prev];
      const item = { ...copy[index], [field]: value };

      // Auto compute wastePercent when waste or done changes if user hasn't explicitly entered a percent
      if (field === "productionDoneKg" || field === "wasteKg") {
        const done = Number(field === "productionDoneKg" ? value : item.productionDoneKg) || 0;
        const waste = Number(field === "wasteKg" ? value : item.wasteKg) || 0;
        if (done > 0) {
          item.wastePercent = Number(((waste / done) * 100).toFixed(2));
        } else {
          item.wastePercent = 0;
        }
      }

      copy[index] = item;
      return copy;
    });
    scheduleAutoSave();
  };

  const toggleRunExpanded = (idx: number) => {
    setExpandedRuns((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) {
        next.delete(idx);
      } else {
        next.add(idx);
      }
      return next;
    });
  };

  const handleExpandAll = () => {
    setExpandedRuns(new Set(entries.map((_, i) => i)));
  };

  const handleCollapseAll = () => {
    setExpandedRuns(new Set());
  };

  // Aggregated shift summary statistics
  const totalPlannedKg = entries.reduce((acc, e) => acc + (Number(e.plannedProductionKg) || 0), 0);
  const totalDoneKg = entries.reduce((acc, e) => acc + (Number(e.productionDoneKg) || 0), 0);
  const totalWasteKg = entries.reduce((acc, e) => acc + (Number(e.wasteKg) || 0), 0);
  const totalGapKg = computeProductionGapKg(totalDoneKg, totalPlannedKg);
  const totalNetKg = totalDoneKg - totalWasteKg;
  const parsedBdMinutes = Number(breakdownMinutes) || 0;
  const effBreakdown = computeTapePlantShiftEfficiencyBreakdown(entries, {
    shiftId,
    shiftName,
    breakdownMinutes: parsedBdMinutes,
  });
  const overallEfficiency = effBreakdown.overallEfficiency;
  const bdTag =
    effBreakdown.breakdownMinutes > 0
      ? ` (-${effBreakdown.breakdownHours}h)`
      : "";
  const effTooltipParts = [
    effBreakdown.hasPp ? `PP: ${effBreakdown.ppEfficiency}% (vs ${effBreakdown.ppCapacityKg.toLocaleString()} KG)` : null,
    effBreakdown.hasLpp ? `LPP: ${effBreakdown.lppEfficiency}% (vs ${effBreakdown.lppCapacityKg.toLocaleString()} KG)` : null,
    effBreakdown.breakdownMinutes > 0
      ? `Breakdown: ${effBreakdown.breakdownMinutes}m (${effBreakdown.breakdownHours}h) • Running: ${effBreakdown.runningHours}/${effBreakdown.shiftMultiplier * 12}h`
      : null,
  ].filter(Boolean);
  const effSubLabel =
    effBreakdown.hasPp && effBreakdown.hasLpp
      ? `PP ${effBreakdown.ppEfficiency}% + LPP ${effBreakdown.lppEfficiency}%${bdTag}`
      : effBreakdown.hasLpp
      ? `LPP / ${(effBreakdown.lppCapacityKg / 1000).toFixed(1)}t${bdTag}`
      : `PP / ${(effBreakdown.ppCapacityKg / 1000).toFixed(1)}t${bdTag}`;

  const handleSave = async (submitStatus: "SAVED" | "SUBMITTED") => {
    if (isReadOnly) return;
    if (entries.length === 0) {
      toast.error("No recipe plans found for this shift. Please add plans first.");
      return;
    }

    setSaving(true);
    try {
      const payload = {
        date,
        shiftId,
        operatorName,
        operatorId,
        breakdownMinutes: parsedBdMinutes,
        breakdownReason,
        entries,
        status: submitStatus,
        clientId: realtime.clientId,
      };

      const res = await fetch("/api/production/tape-plant/post-production", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Failed to save post-production");
      }

      lastSavedPayloadRef.current = JSON.stringify({
        date,
        shiftId,
        operatorName,
        operatorId,
        breakdownMinutes: parsedBdMinutes,
        breakdownReason,
        entries,
        status: submitStatus,
      });
      hasUnsavedLocalEditsRef.current = false;
      autoSave.reset(new Date());
      broadcastSyncRef.current?.({
        action: submitStatus === "SUBMITTED" ? "SUBMIT" : "SAVE",
        date,
        shift: shiftId,
      });
      setStatus(submitStatus);
      toast.success(
        submitStatus === "SUBMITTED"
          ? "Post-production record submitted successfully"
          : "Post-production record saved"
      );
    } catch (err: any) {
      toast.error(err.message || "Failed to save post-production");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center p-16 bg-white rounded-xl border border-slate-200">
        <Loader2 className="h-6 w-6 animate-spin text-primary mr-2" />
        <span className="text-sm font-medium text-slate-500">Loading Post-Production Data...</span>
      </div>
    );
  }

  return (
    <div className="space-y-4 md:space-y-6 w-full min-w-0 max-w-full">
      {/* ── Top Header & Action Bar ── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-3.5 sm:p-4 rounded-xl border border-slate-200 shadow-sm min-w-0">
        {/* Desktop Header Left */}
        <div className="hidden sm:flex items-center gap-2.5">
          <div className="p-2.5 bg-purple-50 text-purple-600 rounded-xl border border-purple-100 shrink-0">
            <PackageCheck className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold text-slate-900 leading-tight">5. Post Production Entry</h2>
              <span
                className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border ${
                  status === "APPROVED"
                    ? "bg-emerald-50 text-emerald-700 border-emerald-300"
                    : status === "SUBMITTED"
                    ? "bg-sky-50 text-sky-700 border-sky-200"
                    : "bg-blue-50 text-blue-700 border-blue-200"
                }`}
              >
                {status === "APPROVED" ? "APPROVED • LOCKED" : status === "SUBMITTED" ? "SUBMITTED" : "SAVED"}
              </span>
              {backgroundSyncing && (
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full border border-slate-200">
                  <Loader2 className="h-2.5 w-2.5 animate-spin text-sky-600" />
                  Syncing
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500">Actual production reconciliation, waste tracking &amp; efficiency</p>
          </div>
        </div>

        {/* Desktop Header Controls */}
        <div className="hidden sm:flex items-center gap-2 sm:gap-2.5 flex-wrap w-full sm:w-auto">
          <div className="flex-1 sm:flex-none min-w-[200px]">
            <OperatorSelect
              disabled={isReadOnly}
              value={operatorName}
              operatorId={operatorId}
              onChange={(name, id) => {
                setOperatorName(name);
                setOperatorId(id || "");
                scheduleAutoSave();
              }}
              section="TAPE_PLANT"
            />
          </div>

          {/* Desktop Auto-save Status Indicator */}
          <RealtimeSyncBadge
            isConnected={realtime.isConnected}
            lastUpdatedBy={realtime.lastUpdatedBy}
            lastUpdatedAt={realtime.lastUpdatedAt}
            lastAction={realtime.lastAction}
            isSelfUpdate={realtime.isSelfUpdate}
          />

          <AutoSaveStatusPill
            autoSaving={autoSaving}
            lastAutoSavedAt={lastAutoSavedAt}
            saveError={autoSave.autoSaveError}
            onRetry={() => {
              void autoSave.flush();
            }}
            savedPrefix="Auto-saved"
          />

          <button
            type="button"
            disabled={loading || refreshing || saving}
            onClick={() => fetchPostProductionData(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-lg transition-all active:scale-95 disabled:opacity-50 h-8 cursor-pointer"
            title="Reload latest recipes from Planning"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin text-primary" : ""}`} />
            <span>Sync Planning</span>
          </button>

          <button
            type="button"
            disabled={entries.length === 0}
            onClick={() => setShowPrintModal(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-semibold rounded-lg transition-all active:scale-95 disabled:opacity-50 h-8 cursor-pointer shadow-xs"
            title="Print Post-Production Entry Sheet"
          >
            <Printer className="h-3.5 w-3.5 text-slate-600" />
            <span>Print Sheet</span>
          </button>

          {!isReadOnly && (
            <button
              type="button"
              disabled={saving || entries.length === 0}
              onClick={() => handleSave("SUBMITTED")}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-primary hover:bg-primary/90 text-white text-xs font-semibold rounded-lg shadow-sm transition-all active:scale-95 disabled:opacity-50 h-8 cursor-pointer"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle className="h-3.5 w-3.5" />}
              <span>Submit Output</span>
            </button>
          )}
        </div>

        {/* ── Mobile Streamlined Header (< sm) — No Redundant Heading ── */}
        <div className="sm:hidden space-y-2.5 w-full">
          {/* Row 1: Operator Selector */}
          <div className="w-full">
            <OperatorSelect
              disabled={isReadOnly}
              value={operatorName}
              operatorId={operatorId}
              onChange={(name, id) => {
                setOperatorName(name);
                setOperatorId(id || "");
                scheduleAutoSave();
              }}
              section="TAPE_PLANT"
            />
          </div>

          {/* Row 2: Status & Balanced Action Buttons */}
          <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
            <div className="flex items-center gap-2">
              <span
                className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border ${
                  status === "APPROVED"
                    ? "bg-emerald-50 text-emerald-700 border-emerald-300"
                    : status === "SUBMITTED"
                    ? "bg-sky-50 text-sky-700 border-sky-200"
                    : "bg-blue-50 text-blue-700 border-blue-200"
                }`}
              >
                {status === "APPROVED" ? "APPROVED • LOCKED" : status === "SUBMITTED" ? "SUBMITTED" : "SAVED"}
              </span>
              {backgroundSyncing && (
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full border border-slate-200">
                  <Loader2 className="h-2.5 w-2.5 animate-spin text-sky-600" />
                  Syncing
                </span>
              )}
              {autoSaving ? (
                <span className="p-1 bg-slate-100 text-slate-500 rounded text-[10px] inline-flex items-center gap-1">
                  <Loader2 className="h-3 w-3 animate-spin text-primary" />
                </span>
              ) : autoSave.autoSaveError ? (
                <button
                  type="button"
                  onClick={() => {
                    void autoSave.flush();
                  }}
                  className="px-2 py-0.5 bg-rose-50 text-rose-700 border border-rose-200 rounded text-[10px] font-semibold cursor-pointer"
                >
                  Retry
                </button>
              ) : lastAutoSavedAt ? (
                <span className="text-[10px] text-emerald-600 font-medium inline-flex items-center gap-0.5" title="Auto-saved">
                  <CheckCircle className="h-3 w-3" />
                </span>
              ) : null}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={entries.length === 0}
                onClick={() => setShowPrintModal(true)}
                className="inline-flex items-center gap-1 px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg shadow-xs transition-all active:scale-95 disabled:opacity-50 cursor-pointer"
                title="Print Sheet"
              >
                <Printer className="h-3.5 w-3.5 text-slate-600" />
                <span>Print</span>
              </button>

              {!isReadOnly && (
                <button
                  type="button"
                  disabled={saving || entries.length === 0}
                  onClick={() => handleSave("SUBMITTED")}
                  className="inline-flex items-center gap-1 px-3.5 py-1.5 bg-primary hover:bg-primary/90 text-white text-xs font-semibold rounded-lg shadow-sm transition-all active:scale-95 disabled:opacity-50 cursor-pointer"
                >
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle className="h-3.5 w-3.5" />}
                  <span>Submit</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Empty State when no plans exist for shift */}
      {entries.length === 0 ? (
        <div className="p-8 text-center bg-white rounded-xl border border-dashed border-slate-300 shadow-sm space-y-4">
          <div className="inline-flex p-3 bg-amber-50 text-amber-600 rounded-full">
            <ClipboardList className="h-6 w-6" />
          </div>
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-slate-800">No Planned Recipes Found for This Shift</h3>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Before entering post-production quantities, please define and save recipe runs in the <strong>1. Planning</strong> submodule. Once saved, all planned recipes will immediately appear here.
            </p>
          </div>
          <div>
            <button
              type="button"
              disabled={refreshing}
              onClick={() => fetchPostProductionData(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-primary hover:bg-primary/90 text-white text-xs font-semibold rounded-lg shadow-sm transition-all cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
              <span>Refresh from Planning</span>
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Shift Aggregate Summary KPI Cards (Responsive for both Mobile & Desktop) */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 sm:gap-3">
            <div className="p-2.5 sm:p-3 bg-white rounded-xl border border-slate-200 shadow-sm">
              <div className="flex items-center justify-between text-slate-500 mb-1">
                <span className="text-[10px] sm:text-[11px] font-bold uppercase">Planned</span>
                <Scale className="h-3.5 w-3.5 text-slate-400" />
              </div>
              <div className="text-sm sm:text-base font-extrabold text-slate-900 font-mono">
                {totalPlannedKg.toLocaleString()} <span className="text-[10px] sm:text-xs font-medium text-slate-400">KG</span>
              </div>
            </div>

            <div className="p-2.5 sm:p-3 bg-blue-50/50 rounded-xl border border-blue-200 shadow-sm">
              <div className="flex items-center justify-between text-blue-700 mb-1">
                <span className="text-[10px] sm:text-[11px] font-extrabold uppercase">Done</span>
                <TrendingUp className="h-3.5 w-3.5 text-blue-500" />
              </div>
              <div className="text-sm sm:text-base font-extrabold text-blue-950 font-mono">
                {totalDoneKg.toLocaleString()} <span className="text-[10px] sm:text-xs font-medium text-blue-600">KG</span>
              </div>
            </div>

            <div
              className={`p-2.5 sm:p-3 rounded-xl border shadow-sm ${
                totalGapKg >= 0
                  ? "bg-emerald-50/50 border-emerald-200"
                  : "bg-amber-50/50 border-amber-200"
              }`}
            >
              <div
                className={`flex items-center justify-between mb-1 ${
                  totalGapKg >= 0 ? "text-emerald-700" : "text-amber-700"
                }`}
              >
                <span className="text-[10px] sm:text-[11px] font-bold uppercase">Gap</span>
                <AlertCircle
                  className={`h-3.5 w-3.5 ${
                    totalGapKg >= 0 ? "text-emerald-500" : "text-amber-500"
                  }`}
                />
              </div>
              <div
                className={`text-sm sm:text-base font-extrabold font-mono ${
                  totalGapKg >= 0 ? "text-emerald-900" : "text-amber-900"
                }`}
              >
                {formatSignedKg(totalGapKg)}{" "}
                <span
                  className={`text-[10px] sm:text-xs font-medium ${
                    totalGapKg >= 0 ? "text-emerald-600" : "text-amber-600"
                  }`}
                >
                  KG
                </span>
              </div>
            </div>

            <div className="p-2.5 sm:p-3 bg-red-50/50 rounded-xl border border-red-200 shadow-sm">
              <div className="flex items-center justify-between text-red-700 mb-1">
                <span className="text-[10px] sm:text-[11px] font-extrabold uppercase">Waste</span>
                <Percent className="h-3.5 w-3.5 text-red-500" />
              </div>
              <div className="text-sm sm:text-base font-extrabold text-red-950 font-mono">
                {totalWasteKg.toLocaleString()} <span className="text-[10px] sm:text-xs font-medium text-red-600">KG</span>
              </div>
            </div>

            <div className="p-2.5 sm:p-3 bg-emerald-50/50 rounded-xl border border-emerald-200 shadow-sm">
              <div className="flex items-center justify-between text-emerald-800 mb-1">
                <span className="text-[10px] sm:text-[11px] font-extrabold uppercase">Net Output</span>
                <PackageCheck className="h-3.5 w-3.5 text-emerald-600" />
              </div>
              <div className="text-sm sm:text-base font-black text-emerald-950 font-mono">
                {totalNetKg.toLocaleString()} <span className="text-[10px] sm:text-xs font-semibold text-emerald-700">KG</span>
              </div>
            </div>

            <div
              className="p-2.5 sm:p-3 bg-indigo-50/50 rounded-xl border border-indigo-200 shadow-sm col-span-2 sm:col-span-1"
              title={
                effTooltipParts.length > 0
                  ? effTooltipParts.join(" | ")
                  : `PP capacity: ${effBreakdown.ppCapacityKg.toLocaleString()} KG · LPP capacity: ${effBreakdown.lppCapacityKg.toLocaleString()} KG`
              }
            >
              <div className="flex items-center justify-between text-indigo-700 mb-1">
                <span className="text-[10px] sm:text-[11px] font-bold uppercase">Efficiency</span>
                <Layers className="h-3.5 w-3.5 text-indigo-500" />
              </div>
              <div className="flex items-baseline gap-1.5 flex-wrap">
                <span className="text-sm sm:text-base font-extrabold text-indigo-950 font-mono">
                  {overallEfficiency}%
                </span>
                <span className="text-[10px] font-mono text-indigo-600/80">
                  {effSubLabel}
                </span>
              </div>
            </div>
          </div>

          {/* ── Entry Sheet Container (Expand / Fullscreen toggle matching other sheets) ── */}
          <div
            className={
              isFullscreen
                ? "fixed inset-0 z-50 bg-background flex flex-col p-4 md:p-6 shadow-2xl overflow-hidden"
                : "bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden"
            }
          >
            {/* Entry Sheet Toolbar */}
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setIsFullscreen((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 transition-all shadow-2xs cursor-pointer active:scale-95 shrink-0"
                  title={isFullscreen ? "Collapse back to normal view (Esc)" : "Expand entry sheet to fullscreen"}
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
                </button>
                <span className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                  Post Production Entry Sheet
                </span>
              </div>
              <div className="flex items-center gap-2.5">
                {isFullscreen && (autoSaving ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600">
                    <Loader2 className="h-3 w-3 animate-spin text-primary" />
                    Saving...
                  </span>
                ) : lastAutoSavedAt ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                    <CheckCircle className="h-3 w-3 text-emerald-600" />
                    Saved
                  </span>
                ) : null)}
                <span className="text-[11px] text-slate-500 font-medium">
                  {entries.length} {entries.length === 1 ? "recipe run" : "recipe runs"}
                </span>
              </div>
            </div>

            <div className={isFullscreen ? "flex-1 overflow-y-auto p-3 sm:p-4 space-y-4 bg-slate-50/60" : "p-3 sm:p-4 space-y-4 bg-slate-50/40"}>
              {/* ── Mobile Toolbar (Expand All / Collapse All on < md) ── */}
          <div className="flex md:hidden items-center justify-between p-3 bg-white rounded-xl border border-slate-200 shadow-xs text-xs font-semibold text-slate-600">
            <div className="flex items-center gap-2">
              <span className="font-bold text-slate-900">{entries.length}</span>
              <span>Recipe Runs</span>
              <button
                type="button"
                disabled={loading || refreshing || saving}
                onClick={() => fetchPostProductionData(true)}
                className="inline-flex items-center gap-1 px-2 py-0.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-[11px] font-semibold transition-colors cursor-pointer ml-1"
                title="Sync from Planning"
              >
                <RefreshCw className={`h-3 w-3 ${refreshing ? "animate-spin text-primary" : ""}`} />
                <span>Sync</span>
              </button>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleExpandAll}
                className="text-xs text-primary hover:underline font-semibold cursor-pointer"
              >
                Expand All
              </button>
              <span className="text-slate-300">•</span>
              <button
                type="button"
                onClick={handleCollapseAll}
                className="text-xs text-slate-500 hover:underline font-medium cursor-pointer"
              >
                Collapse All
              </button>
            </div>
          </div>

          {/* ── Mobile Recipe Output Cards (< md) ── */}
          <div className="flex md:hidden flex-col gap-3">
            {entries.map((entry, index) => {
              const isExpanded = expandedRuns.has(index);
              const planned = Number(entry.plannedProductionKg) || 0;
              const done = Number(entry.productionDoneKg) || 0;
              const gap = computeProductionGapKg(done, planned);
              const waste = Number(entry.wasteKg) || 0;
              const net = done - waste;
              const isBoth = Boolean(entry.isDayNight);
              const entryLockedInAll = isAllShiftView && isBoth;
              const shiftBadgeLabel = isBoth
                ? "Both Shifts (Day+Night 24h)"
                : entry.shiftName?.replace(/Shift/i, "").replace(/\(.*?\)/g, "").trim() ||
                  (shiftName?.toLowerCase().includes("night") ? "Night" : "Day");
              const shiftBadgeClass = isBoth
                ? "bg-amber-50 text-amber-900 border-amber-300"
                : shiftBadgeLabel.toLowerCase().includes("night")
                ? "bg-purple-50 text-purple-800 border-purple-200"
                : "bg-blue-50 text-blue-800 border-blue-200";
              const total24hWaste = (Number(entry.carryoverWasteKg) || 0) + waste;

              return (
                <div
                  key={entry.id || `entry-mobile-${index}`}
                  id={`recipe-run-card-${index}`}
                  className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden transition-all"
                >
                  {/* Card Header (Tap to expand/collapse) */}
                  <div
                    onClick={() => toggleRunExpanded(index)}
                    className={`flex items-center justify-between p-3 cursor-pointer select-none transition-colors ${
                      isExpanded ? "bg-slate-50/80 border-b border-slate-200" : "bg-white hover:bg-slate-50/50"
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-wrap">
                      <span className="inline-flex items-center justify-center px-2 py-0.5 rounded text-[11px] font-bold bg-purple-100 text-purple-900 shrink-0">
                        Run #{index + 1}
                      </span>
                      <RecipeQualityBadge value={entry.recipeQuality} />
                      <span className={`inline-flex items-center px-2 py-0.5 rounded border text-[10px] font-bold uppercase shrink-0 ${shiftBadgeClass}`}>
                        {isBoth ? "Both (D+N)" : shiftBadgeLabel}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 bg-slate-100 px-2 py-0.5 rounded-full">
                        <span>Done:</span>
                        <strong className="text-blue-700 font-mono">{done.toLocaleString()} KG</strong>
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <div className="p-1 text-slate-400">
                        {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                      </div>
                    </div>
                  </div>

                  {/* Card Body (When expanded) */}
                  {isExpanded && (
                    <fieldset disabled={isReadOnly || entryLockedInAll} className="border-0 p-0 m-0 min-w-0 block">
                    <div className="p-3.5 space-y-3 bg-white">
                      {isBoth && (entry.carryoverDoneKg || 0) > 0 && !isAllShiftView && (
                        <div className="text-[11px] bg-amber-50/70 border border-amber-200 rounded-lg px-2.5 py-1.5 text-amber-900 font-medium">
                          24h Plan: <strong>{(entry.originalPlannedKg || planned).toLocaleString()} KG</strong> • Day Done:{" "}
                          <strong>{entry.carryoverDoneKg?.toLocaleString()} KG</strong> • Day Waste:{" "}
                          <strong>{(entry.carryoverWasteKg || 0).toLocaleString()} KG</strong> (24h Waste:{" "}
                          <strong>{total24hWaste.toLocaleString()} KG</strong>)
                        </div>
                      )}
                      {entryLockedInAll && (
                        <div className="text-[11px] bg-slate-100 border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-700 font-medium">
                          Combined Day+Night totals (Day: {entry.shiftBreakdown?.dayDoneKg ?? 0} KG / Night: {entry.shiftBreakdown?.nightDoneKg ?? 0} KG • Waste: {entry.shiftBreakdown?.dayWasteKg ?? 0} + {entry.shiftBreakdown?.nightWasteKg ?? 0} KG). Edit inside Day or Night shift.
                        </div>
                      )}
                      {/* Section 1: Target vs Actual Output */}
                      <div className="rounded-xl border border-blue-200/80 bg-blue-50/20 p-3 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-blue-900 tracking-tight">Production Output</span>
                          <span className="text-[10px] font-semibold text-blue-700 bg-blue-100/70 px-1.5 py-0.5 rounded border border-blue-200">
                            KG
                          </span>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <div className="space-y-0.5">
                            <label className="text-[10px] font-bold text-slate-500 block truncate">Planned Target</label>
                            <div className="h-8 px-2.5 flex items-center justify-end font-mono font-bold text-xs text-slate-700 bg-slate-100 border border-slate-200 rounded">
                              {planned.toLocaleString()} KG
                            </div>
                          </div>

                          <div className="space-y-0.5">
                            <label className="text-[10px] font-bold text-blue-700 block truncate">
                              Production Done <span className="text-red-500">*</span>
                            </label>
                            <input
                              type="number"
                              inputMode="decimal"
                              value={entry.productionDoneKg}
                              placeholder="0.0"
                              onChange={(e) => updateEntryField(index, "productionDoneKg", e.target.value)}
                              className="w-full h-8 px-2.5 text-xs font-extrabold text-blue-900 bg-white border border-blue-300 rounded focus:ring-2 focus:ring-primary outline-none text-right shadow-xs"
                            />
                          </div>
                        </div>
                      </div>

                      {/* Section 2: Gap & Net Yield */}
                      <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/20 p-3 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-emerald-900 tracking-tight">Yield &amp; Balance</span>
                          <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-100/70 px-1.5 py-0.5 rounded border border-emerald-200">
                            Net
                          </span>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <div className="space-y-0.5">
                            <label className="text-[10px] font-bold text-slate-500 block truncate">Gap (Done - Planned)</label>
                            <div
                              className={`h-8 px-2.5 flex items-center justify-end font-mono font-extrabold text-xs bg-white border rounded ${
                                gap >= 0 ? "text-emerald-700 border-emerald-300" : "text-amber-700 border-amber-200"
                              }`}
                            >
                              {formatSignedKg(gap)} KG
                            </div>
                          </div>

                          <div className="space-y-0.5">
                            <label className="text-[10px] font-bold text-emerald-800 block truncate">Net Output (Done - Waste)</label>
                            <div className="h-8 px-2.5 flex items-center justify-end font-mono font-black text-xs text-emerald-800 bg-white border border-emerald-300 rounded shadow-xs">
                              {net.toLocaleString()} KG
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Section 3: Wastage Log */}
                      <div className="rounded-xl border border-rose-200/80 bg-rose-50/20 p-3 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-rose-900 tracking-tight">Wastage &amp; Losses</span>
                          <span className="text-[10px] font-semibold text-rose-700 bg-rose-100/70 px-1.5 py-0.5 rounded border border-rose-200">
                            Loss
                          </span>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <div className="space-y-0.5">
                            <label className="text-[10px] font-bold text-rose-800 block truncate">Waste (KG)</label>
                            <input
                              type="number"
                              inputMode="decimal"
                              value={entry.wasteKg}
                              placeholder="0.0"
                              onChange={(e) => updateEntryField(index, "wasteKg", e.target.value)}
                              className="w-full h-8 px-2.5 text-xs font-extrabold text-rose-900 bg-white border border-rose-300 rounded focus:ring-2 focus:ring-rose-500 outline-none text-right shadow-xs"
                            />
                          </div>

                          <div className="space-y-0.5">
                            <label className="text-[10px] font-bold text-slate-700 block truncate">Waste %</label>
                            <input
                              type="number"
                              inputMode="decimal"
                              step="0.01"
                              value={entry.wastePercent}
                              placeholder="%"
                              onChange={(e) => updateEntryField(index, "wastePercent", e.target.value)}
                              className="w-full h-8 px-2.5 text-xs font-semibold text-slate-800 bg-slate-50 border border-slate-200 rounded focus:bg-white focus:ring-1 focus:ring-primary outline-none text-right"
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                    </fieldset>
                  )}
                </div>
              );
            })}
          </div>

          {/* ── Desktop Dense Per-Recipe Output Cards (md+) ── */}
          <fieldset disabled={isReadOnly} className="hidden md:flex md:flex-col md:space-y-4 border-0 p-0 m-0 min-w-0">
            {entries.map((entry, index) => {
              const planned = Number(entry.plannedProductionKg) || 0;
              const done = Number(entry.productionDoneKg) || 0;
              const gap = computeProductionGapKg(done, planned);
              const waste = Number(entry.wasteKg) || 0;
              const net = done - waste;
              const isBoth = Boolean(entry.isDayNight);
              const entryLockedInAll = isAllShiftView && isBoth;
              const shiftBadgeLabel = isBoth
                ? "Both (Day+Night 24h)"
                : entry.shiftName?.replace(/Shift/i, "").replace(/\(.*?\)/g, "").trim() ||
                  (shiftName?.toLowerCase().includes("night") ? "Night" : "Day");
              const shiftBadgeClass = isBoth
                ? "bg-amber-50 text-amber-900 border-amber-300"
                : shiftBadgeLabel.toLowerCase().includes("night")
                ? "bg-purple-50 text-purple-800 border-purple-200"
                : "bg-blue-50 text-blue-800 border-blue-200";
              const total24hWaste = (Number(entry.carryoverWasteKg) || 0) + waste;

              return (
                <div
                  key={entry.id || `entry-desktop-${index}`}
                  className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden transition-all hover:border-slate-300"
                >
                  {/* Header Row for Recipe Run */}
                  <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <span className="inline-flex items-center justify-center px-2 py-0.5 rounded text-[11px] font-bold bg-slate-200 text-slate-700">
                        Run #{index + 1}
                      </span>
                      <RecipeQualityBadge value={entry.recipeQuality} />
                      <span className={`inline-flex items-center px-2 py-0.5 rounded border text-[10px] font-bold uppercase ${shiftBadgeClass}`}>
                        {shiftBadgeLabel}
                      </span>
                      {isBoth && (entry.carryoverDoneKg || 0) > 0 && !isAllShiftView && (
                        <span className="inline-flex items-center gap-1.5 text-[11px] bg-amber-50 border border-amber-200 text-amber-900 px-2 py-0.5 rounded font-medium">
                          <span>24h Plan: <strong>{(entry.originalPlannedKg || planned).toLocaleString()} KG</strong></span>
                          <span>•</span>
                          <span>Day Done: <strong>{entry.carryoverDoneKg?.toLocaleString()} KG</strong></span>
                          {(entry.carryoverWasteKg || 0) > 0 && (
                            <>
                              <span>•</span>
                              <span>24h Waste: <strong>{total24hWaste.toLocaleString()} KG</strong></span>
                            </>
                          )}
                        </span>
                      )}
                      {entryLockedInAll && entry.shiftBreakdown && (
                        <span className="inline-flex items-center gap-1.5 text-[11px] bg-slate-100 border border-slate-200 text-slate-700 px-2 py-0.5 rounded font-medium">
                          <span>Done: Day <strong>{entry.shiftBreakdown.dayDoneKg}</strong> + Night <strong>{entry.shiftBreakdown.nightDoneKg}</strong></span>
                          <span>•</span>
                          <span>Waste: Day <strong>{entry.shiftBreakdown.dayWasteKg}</strong> + Night <strong>{entry.shiftBreakdown.nightWasteKg}</strong></span>
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-3 text-xs">
                      <span className="text-slate-500">
                        {isBoth && !isAllShiftView && (entry.carryoverDoneKg || 0) > 0 ? "Remaining Target:" : "Planned Target:"}{" "}
                        <strong className="text-slate-800 font-mono font-bold">{planned.toLocaleString()} KG</strong>
                      </span>
                      <span className="text-slate-400">|</span>
                      <span className="text-emerald-700 font-semibold">
                        Net Output: <strong className="text-emerald-800 font-mono font-black">{net.toLocaleString()} KG</strong>
                      </span>
                    </div>
                  </div>

                  {/* Input Grid for this Recipe */}
                  <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 divide-x divide-y md:divide-y-0 divide-slate-200 text-xs">
                    {/* Planned KG (Read-only reference from planning) */}
                    <div className="p-3 bg-slate-50/50">
                      <label className="block text-[11px] font-extrabold text-slate-700 uppercase mb-1">
                        {isBoth && !isAllShiftView && (entry.carryoverDoneKg || 0) > 0 ? "Remaining (KG)" : "Planned (KG)"}
                      </label>
                      <div className="h-8 px-2.5 flex items-center justify-end font-mono font-bold text-xs text-slate-700 bg-slate-100 border border-slate-200 rounded">
                        {planned.toLocaleString()} KG
                      </div>
                    </div>

                    {/* Production Done KG (Input) */}
                    <div className="p-3 bg-blue-50/30">
                      <label className="block text-[11px] font-extrabold text-blue-700 uppercase mb-1">
                        Production Done (KG) <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="number"
                        disabled={isReadOnly || entryLockedInAll}
                        title={entryLockedInAll ? "Edit inside Day or Night shift" : undefined}
                        value={entry.productionDoneKg}
                        placeholder=""
                        onChange={(e) => updateEntryField(index, "productionDoneKg", e.target.value)}
                        className="w-full h-8 px-2.5 text-xs font-extrabold text-blue-900 bg-white border border-blue-300 rounded focus:ring-2 focus:ring-primary outline-none text-right shadow-sm disabled:bg-slate-100 disabled:text-slate-600"
                      />
                    </div>

                    {/* Gap KG (Auto-calculated: Done - Planned) */}
                    <div className="p-3 bg-slate-100/70">
                      <label className="block text-[11px] font-extrabold text-slate-700 uppercase mb-1">
                        Gap (KG)
                      </label>
                      <div
                        className={`h-8 px-2.5 flex items-center justify-end font-mono font-extrabold text-xs bg-white border rounded ${
                          gap >= 0 ? "text-emerald-700 border-emerald-300" : "text-amber-700 border-amber-200"
                        }`}
                      >
                        {formatSignedKg(gap)} KG
                      </div>
                    </div>

                    {/* Waste KG (Input) */}
                    <div className="p-3 bg-red-50/30">
                      <label className="block text-[11px] font-extrabold text-red-700 uppercase mb-1">
                        Waste (KG)
                      </label>
                      <input
                        type="number"
                        disabled={isReadOnly || entryLockedInAll}
                        title={entryLockedInAll ? "Edit inside Day or Night shift" : undefined}
                        value={entry.wasteKg}
                        placeholder=""
                        onChange={(e) => updateEntryField(index, "wasteKg", e.target.value)}
                        className="w-full h-8 px-2.5 text-xs font-extrabold text-red-900 bg-white border border-red-300 rounded focus:ring-2 focus:ring-red-500 outline-none text-right shadow-sm disabled:bg-slate-100 disabled:text-slate-600"
                      />
                    </div>

                    {/* Waste % (Auto-calculated / Editable) */}
                    <div className="p-3 bg-white">
                      <label className="block text-[11px] font-extrabold text-slate-700 uppercase mb-1">
                        Waste %
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        disabled={isReadOnly || entryLockedInAll}
                        value={entry.wastePercent}
                        placeholder="%"
                        onChange={(e) => updateEntryField(index, "wastePercent", e.target.value)}
                        className="w-full h-8 px-2.5 text-xs font-semibold text-slate-800 bg-slate-50 border border-slate-200 rounded focus:bg-white focus:ring-1 focus:ring-primary outline-none text-right disabled:bg-slate-100 disabled:text-slate-600"
                      />
                    </div>

                    {/* Net Production KG (Auto-calculated: Done - Waste) */}
                    <div className="p-3 bg-emerald-50/40">
                      <label className="block text-[11px] font-extrabold text-emerald-800 uppercase mb-1">
                        Net Production (KG)
                      </label>
                      <div className="h-8 px-2.5 flex items-center justify-end font-mono font-black text-sm text-emerald-800 bg-white border border-emerald-300 rounded shadow-sm">
                        {net.toLocaleString()} KG
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </fieldset>

          {/* ── Machine Breakdown & Downtime Adjustment Card (Desktop + Mobile Unified) ── */}
          <div className="bg-white rounded-xl border border-amber-200/90 shadow-sm overflow-hidden">
            <div className="px-4 sm:px-5 py-2.5 bg-amber-50/60 border-b border-amber-200/70 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-amber-600 shrink-0" />
                <span className="text-xs font-extrabold text-amber-950 uppercase tracking-wider">
                  Breakdown &amp; Downtime Adjustment
                </span>
              </div>
              <div className="flex items-center gap-2 flex-wrap text-[11px]">
                <span
                  className={`inline-flex items-center px-2 py-0.5 rounded-full font-mono font-bold border ${
                    effBreakdown.breakdownMinutes > 0
                      ? "bg-amber-100 text-amber-900 border-amber-300"
                      : "bg-white text-slate-600 border-slate-200"
                  }`}
                >
                  {effBreakdown.breakdownMinutes > 0
                    ? `${formatBreakdownHours(effBreakdown.breakdownMinutes)} deducted • Running ${effBreakdown.runningHours} / ${effBreakdown.shiftMultiplier * 12}h`
                    : `Full ${effBreakdown.shiftMultiplier * 12}.00 hrs Run • 0m Breakdown`}
                </span>
              </div>
            </div>

            <fieldset disabled={isReadOnly || isAllShiftView} className="border-0 p-0 m-0 min-w-0 block">
              <div className="grid grid-cols-2 md:grid-cols-12 divide-x divide-y md:divide-y-0 divide-slate-200 text-xs">
                {/* Breakdown in Minutes */}
                <div className="col-span-1 md:col-span-2 p-3 bg-amber-50/20">
                  <label className="block text-[10px] sm:text-[11px] font-extrabold text-amber-900 uppercase mb-1">
                    Breakdown (Mins)
                  </label>
                  <div className="relative flex items-center">
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={effBreakdown.totalShiftMinutes}
                      value={breakdownMinutes}
                      placeholder="0"
                      title={
                        isAllShiftView
                          ? "Edit Breakdown inside individual Day or Night shift"
                          : `Enter breakdown downtime in minutes (0 - ${effBreakdown.totalShiftMinutes})`
                      }
                      onChange={(e) => {
                        setBreakdownMinutes(e.target.value);
                        scheduleAutoSave();
                      }}
                      className="w-full h-8 pl-2.5 pr-9 text-xs font-extrabold font-mono text-amber-950 bg-white border border-amber-300 rounded focus:ring-2 focus:ring-amber-500 outline-none text-right shadow-2xs disabled:bg-slate-100 disabled:text-slate-600"
                    />
                    <span className="absolute right-2.5 text-[10px] font-bold text-amber-700 pointer-events-none">
                      min
                    </span>
                  </div>
                </div>

                {/* Breakdown Hours (Auto-converted) */}
                <div className="col-span-1 md:col-span-2 p-3 bg-slate-50/60">
                  <label className="block text-[10px] sm:text-[11px] font-extrabold text-slate-700 uppercase mb-1">
                    Breakdown Hours
                  </label>
                  <div className="h-8 px-2.5 flex items-center justify-between font-mono font-bold text-xs text-slate-800 bg-slate-100 border border-slate-200 rounded">
                    <span className="text-[10px] text-slate-500">{effBreakdown.runningHours}h run</span>
                    <span>{formatBreakdownHours(effBreakdown.breakdownMinutes)}</span>
                  </div>
                </div>

                {/* Adjusted Target Capacity */}
                <div className="col-span-2 md:col-span-3 p-3 bg-indigo-50/20">
                  <label className="block text-[10px] sm:text-[11px] font-extrabold text-indigo-900 uppercase mb-1">
                    Adj. Target Production
                  </label>
                  <div className="h-8 px-2.5 flex items-center justify-between font-mono text-xs bg-white border border-indigo-200 rounded">
                    <span className="font-bold text-indigo-950 truncate">
                      {effBreakdown.hasPp && effBreakdown.hasLpp
                        ? `PP ${Math.round(effBreakdown.ppCapacityKg).toLocaleString()} / LPP ${Math.round(effBreakdown.lppCapacityKg).toLocaleString()} KG`
                        : effBreakdown.hasLpp
                        ? `${Math.round(effBreakdown.lppCapacityKg).toLocaleString()} KG (LPP)`
                        : `${Math.round(effBreakdown.ppCapacityKg).toLocaleString()} KG (PP)`}
                    </span>
                    {effBreakdown.breakdownMinutes > 0 && (
                      <span className="text-[10px] text-slate-400 line-through ml-1 shrink-0">
                        {effBreakdown.hasLpp && !effBreakdown.hasPp
                          ? effBreakdown.baseLppCapacityKg.toLocaleString()
                          : effBreakdown.basePpCapacityKg.toLocaleString()}
                      </span>
                    )}
                  </div>
                </div>

                {/* Breakdown Reason / Remarks */}
                <div className="col-span-2 md:col-span-5 p-3 bg-white">
                  <label className="block text-[10px] sm:text-[11px] font-extrabold text-slate-700 uppercase mb-1">
                    Breakdown Reason / Remarks
                  </label>
                  <input
                    type="text"
                    list="tape-plant-breakdown-reasons"
                    value={breakdownReason}
                    placeholder={
                      isAllShiftView
                        ? "Combined Day + Night breakdown notes (edit inside Day / Night)"
                        : "Select or enter breakdown reason / remarks..."
                    }
                    onChange={(e) => {
                      setBreakdownReason(e.target.value);
                      scheduleAutoSave();
                    }}
                    className="w-full h-8 px-2.5 text-xs font-medium text-slate-800 bg-slate-50 border border-slate-200 rounded focus:bg-white focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 outline-none disabled:bg-slate-100 disabled:text-slate-600"
                  />
                  <datalist id="tape-plant-breakdown-reasons">
                    {TAPE_PLANT_BREAKDOWN_REASONS.map((reason) => (
                      <option key={reason} value={reason} />
                    ))}
                  </datalist>
                </div>
              </div>
            </fieldset>
          </div>
            </div>
          </div>
        </>
      )}

      {/* Post Production Print Preview Modal */}
      <PostProductionPrintPreviewModal
        open={showPrintModal}
        onClose={() => setShowPrintModal(false)}
        date={date}
        shiftId={shiftId}
        shiftName={shiftName}
        operatorName={operatorName}
        status={status}
        entries={entries}
        breakdownMinutes={effBreakdown.breakdownMinutes}
        breakdownReason={breakdownReason}
      />
    </div>
  );
}
