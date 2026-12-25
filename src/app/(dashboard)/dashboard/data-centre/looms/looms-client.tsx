"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Cpu,
  LayoutGrid,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
} from "lucide-react";
import { DataCentreExportActions } from "@/components/data-centre/DataCentreExportActions";
import { useModulePermissions } from "@/components/providers/PermissionsProvider";
import {
  MAX_FACTORY_LOOMS,
  MIN_FACTORY_LOOMS,
  type LoomFleetStatus,
} from "@/lib/loom/loom-constants";
import { broadcastLoomCountUpdated } from "@/hooks/useFactoryLoomsCount";

type FilterMode = "ALL" | "ALLOCATED" | "IDLE";

export function LoomsClient() {
  const { canUpdate } = useModulePermissions(["DATA_CENTRE", "PRODUCTION"]);
  const [fleet, setFleet] = useState<LoomFleetStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [targetInput, setTargetInput] = useState<string>("");
  const [conflictMessage, setConflictMessage] = useState<string | null>(null);
  const [confirmDeductTarget, setConfirmDeductTarget] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [filterMode, setFilterMode] = useState<FilterMode>("ALL");

  const fetchFleet = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/data-centre/looms?_t=${Date.now()}`, {
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error || "Failed to load Circular Looms");
      }
      setFleet(json);
      setTargetInput(String(json.totalLooms));
      setConflictMessage(null);
      broadcastLoomCountUpdated(json.totalLooms);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to load Circular Looms");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchFleet();
  }, [fetchFleet]);

  const applyLoomCount = async (nextTotal: number) => {
    if (!canUpdate || !fleet) return;
    if (nextTotal < MIN_FACTORY_LOOMS || nextTotal > MAX_FACTORY_LOOMS) {
      toast.error(`Loom count must be between ${MIN_FACTORY_LOOMS} and ${MAX_FACTORY_LOOMS}.`);
      return;
    }
    if (nextTotal === fleet.totalLooms) return;

    setSaving(true);
    setConflictMessage(null);
    try {
      const res = await fetch("/api/data-centre/looms", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "SET",
          totalLooms: nextTotal,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (res.status === 409) {
          setConflictMessage(json.error || "Cannot deduct occupied loom(s).");
        }
        throw new Error(json.error || "Failed to update Circular Looms count");
      }

      setFleet(json);
      setTargetInput(String(json.totalLooms));
      setConfirmDeductTarget(null);
      broadcastLoomCountUpdated(json.totalLooms);
      toast.success(
        json.delta > 0
          ? `Added ${json.delta} loom(s) (Total: ${json.totalLooms})`
          : `Deducted ${Math.abs(json.delta)} loom(s) (Total: ${json.totalLooms})`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update Circular Looms count");
    } finally {
      setSaving(false);
    }
  };

  const handleRequestChange = (nextTotal: number) => {
    if (!fleet || saving) return;
    const clamped = Math.max(MIN_FACTORY_LOOMS, Math.min(MAX_FACTORY_LOOMS, nextTotal));
    if (clamped < fleet.totalLooms) {
      // Proactive check before opening dialog
      const blocked = fleet.looms.filter((l) => l.loomNumber > clamped && l.isAllocated);
      if (blocked.length > 0) {
        const preview = blocked
          .slice(0, 5)
          .map((b) => `#${b.loomNumber} (${b.qualityCode})`)
          .join(", ");
        const msg = `Cannot deduct to ${clamped} looms: Loom(s) ${preview}${
          blocked.length > 5 ? ` and ${blocked.length - 5} more` : ""
        } are currently allocated. Unassign them in Loom Summary first.`;
        setConflictMessage(msg);
        toast.error(msg);
        return;
      }
      setConfirmDeductTarget(clamped);
      return;
    }
    void applyLoomCount(clamped);
  };

  const parsedTarget = parseInt(targetInput, 10);
  const isTargetValid =
    Number.isFinite(parsedTarget) &&
    parsedTarget >= MIN_FACTORY_LOOMS &&
    parsedTarget <= MAX_FACTORY_LOOMS;
  const pendingDelta = fleet && isTargetValid ? parsedTarget - fleet.totalLooms : 0;

  const filteredLooms = useMemo(() => {
    if (!fleet) return [];
    const q = search.trim().toLowerCase();
    return fleet.looms.filter((l) => {
      if (filterMode === "ALLOCATED" && !l.isAllocated) return false;
      if (filterMode === "IDLE" && l.isAllocated) return false;
      if (!q) return true;
      return (
        String(l.loomNumber).includes(q) ||
        `loom #${l.loomNumber}`.includes(q) ||
        (l.qualityCode || "").toLowerCase().includes(q) ||
        (l.colorGroup || "").toLowerCase().includes(q)
      );
    });
  }, [fleet, search, filterMode]);

  if (loading && !fleet) {
    return (
      <div className="flex items-center justify-center py-20 text-slate-500 text-sm gap-2">
        <Loader2 className="h-5 w-5 animate-spin text-primary" />
        <span>Loading Circular Looms registry...</span>
      </div>
    );
  }

  if (!fleet) return null;

  return (
    <div className="space-y-6">
      {/* KPI Bento Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Total Active Looms</span>
            <LayoutGrid className="h-4 w-4 text-slate-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold font-mono text-slate-900">
              {fleet.totalLooms}
            </span>
            <span className="text-xs font-mono text-slate-400">
              Loom #1 – #{fleet.totalLooms}
            </span>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Allocated Looms</span>
            <Activity className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold font-mono text-emerald-700">
              {fleet.allocatedCount}
            </span>
            <span className="text-xs text-slate-400">assigned</span>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Idle / Free</span>
            <Cpu className="h-4 w-4 text-amber-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold font-mono text-slate-900">
              {fleet.idleCount}
            </span>
            <span className="text-xs text-slate-400">available</span>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Safe Deduction Floor</span>
            <ShieldCheck className="h-4 w-4 text-sky-600" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold font-mono text-slate-900">
              #{fleet.minSafeFloor}
            </span>
            <span className="text-xs text-slate-400">highest occupied</span>
          </div>
        </div>
      </div>

      {/* Add / Deduct Control Card */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-2xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Shed Capacity Adjustment
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Add new circular looms or deduct existing tail looms. Historical production logs remain preserved.
            </p>
          </div>
          <button
            type="button"
            onClick={fetchFleet}
            disabled={loading || saving}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>

        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          {/* Primary Stepper */}
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={!canUpdate || saving || fleet.totalLooms <= MIN_FACTORY_LOOMS}
              onClick={() => handleRequestChange(fleet.totalLooms - 1)}
              className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-lg border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-200 hover:text-rose-700 text-slate-700 text-xs font-semibold transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              title="Deduct 1 loom from shed"
            >
              <Minus className="h-4 w-4" />
              <span>Deduct 1 Loom</span>
            </button>

            <div className="flex items-center border border-slate-200 rounded-lg bg-slate-50 px-2 h-10">
              <input
                type="number"
                min={MIN_FACTORY_LOOMS}
                max={MAX_FACTORY_LOOMS}
                disabled={!canUpdate || saving}
                value={targetInput}
                onChange={(e) => {
                  setTargetInput(e.target.value);
                  setConflictMessage(null);
                }}
                aria-label="Total Circular Looms"
                className="w-20 bg-transparent text-center font-mono text-sm font-bold text-slate-900 focus:outline-none disabled:opacity-60"
              />
              <span className="text-[11px] font-medium text-slate-400 pr-1.5">looms</span>
            </div>

            <button
              type="button"
              disabled={!canUpdate || saving || fleet.totalLooms >= MAX_FACTORY_LOOMS}
              onClick={() => handleRequestChange(fleet.totalLooms + 1)}
              className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-lg border border-slate-200 bg-white hover:bg-emerald-50 hover:border-emerald-200 hover:text-emerald-700 text-slate-700 text-xs font-semibold transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              title="Add 1 loom to shed"
            >
              <Plus className="h-4 w-4" />
              <span>Add 1 Loom</span>
            </button>

            {canUpdate && isTargetValid && pendingDelta !== 0 && (
              <button
                type="button"
                disabled={saving}
                onClick={() => handleRequestChange(parsedTarget)}
                className="inline-flex items-center gap-1.5 h-10 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold shadow-xs transition-all cursor-pointer disabled:opacity-50"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>
                  {pendingDelta > 0
                    ? `Add ${pendingDelta} (${fleet.totalLooms} → ${parsedTarget})`
                    : `Deduct ${Math.abs(pendingDelta)} (${fleet.totalLooms} → ${parsedTarget})`}
                </span>
              </button>
            )}
          </div>

          {/* Quick Batch Pills & Loom Summary Shortcut */}
          <div className="flex flex-wrap items-center gap-2">
            {canUpdate && (
              <div className="flex items-center gap-1.5 text-xs">
                <span className="text-[11px] text-slate-400 font-medium mr-1">Quick:</span>
                {[-3, -1, 1, 3, 5].map((d) => {
                  const nextVal = fleet.totalLooms + d;
                  const disabled =
                    saving || nextVal < MIN_FACTORY_LOOMS || nextVal > MAX_FACTORY_LOOMS;
                  return (
                    <button
                      key={d}
                      type="button"
                      disabled={disabled}
                      onClick={() => handleRequestChange(nextVal)}
                      className={`px-2.5 py-1 rounded-md border text-xs font-mono font-semibold transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                        d > 0
                          ? "bg-emerald-50/70 border-emerald-200 text-emerald-700 hover:bg-emerald-100"
                          : "bg-slate-50 border-slate-200 text-slate-600 hover:bg-rose-50 hover:border-rose-200 hover:text-rose-700"
                      }`}
                    >
                      {d > 0 ? `+${d}` : d}
                    </button>
                  );
                })}
              </div>
            )}

            <DataCentreExportActions
              disabled={loading}
              getConfig={() => ({
                moduleKey: "CIRCULAR-LOOMS",
                title: "Circular Looms Fleet Registry",
                subtitle: `Active Shed Capacity: #1 – #${fleet.totalLooms} (${fleet.allocatedCount} Allocated, ${fleet.idleCount} Idle)`,
                filtersSummary: filterMode !== "ALL" ? `Filter: ${filterMode}` : undefined,
                summaryStats: [
                  { label: "Total Looms", value: fleet.totalLooms },
                  { label: "Allocated", value: fleet.allocatedCount },
                  { label: "Idle / Free", value: fleet.idleCount },
                  { label: "Showing", value: filteredLooms.length },
                ],
                columns: [
                  { key: "loomNumber", label: "Loom #", align: "center", getValue: (l) => `Loom #${l.loomNumber}` },
                  { key: "status", label: "Allocation Status", align: "center", getValue: (l) => (l.isAllocated ? "ALLOCATED" : "IDLE") },
                  { key: "qualityCode", label: "Assigned Quality", getValue: (l) => l.qualityCode || "—" },
                  { key: "colorGroup", label: "Color Group", getValue: (l) => l.colorGroup || "—" },
                ],
                rows: filteredLooms,
              })}
            />

            <Link
              href="/dashboard/production/loom?tab=summary"
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors"
            >
              <span>Loom Summary</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>

        {/* Conflict Warning Banner */}
        {conflictMessage && (
          <div className="flex items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50/80 px-3.5 py-2.5 text-xs text-rose-800">
            <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="font-medium">{conflictMessage}</p>
            </div>
          </div>
        )}
      </div>

      {/* Minimalist Shed Matrix */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-2xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Shed Matrix (#1 – #{fleet.totalLooms})
            </h2>
            <p className="text-xs text-slate-500">
              Live assignment state across all active circular looms
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search loom # or quality..."
                className="h-8.5 pl-8 pr-3 text-xs border border-slate-200 rounded-lg bg-slate-50 focus:bg-white focus:outline-none focus:ring-1 focus:ring-slate-300 w-48"
              />
            </div>

            <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs font-medium">
              <button
                type="button"
                onClick={() => setFilterMode("ALL")}
                className={`px-2.5 py-1 rounded-md transition-all cursor-pointer ${
                  filterMode === "ALL"
                    ? "bg-white text-slate-900 shadow-2xs font-semibold"
                    : "text-slate-600"
                }`}
              >
                All ({fleet.totalLooms})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode("ALLOCATED")}
                className={`px-2.5 py-1 rounded-md transition-all cursor-pointer ${
                  filterMode === "ALLOCATED"
                    ? "bg-white text-slate-900 shadow-2xs font-semibold"
                    : "text-slate-600"
                }`}
              >
                Allocated ({fleet.allocatedCount})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode("IDLE")}
                className={`px-2.5 py-1 rounded-md transition-all cursor-pointer ${
                  filterMode === "IDLE"
                    ? "bg-white text-slate-900 shadow-2xs font-semibold"
                    : "text-slate-600"
                }`}
              >
                Idle ({fleet.idleCount})
              </button>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-3 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-10 gap-2 max-h-[420px] overflow-y-auto pr-0.5">
          {filteredLooms.map((loom) => (
            <div
              key={loom.loomNumber}
              title={
                loom.isAllocated
                  ? `Loom #${loom.loomNumber} — ${loom.qualityCode}`
                  : `Loom #${loom.loomNumber} — Idle`
              }
              className={`rounded-lg border px-2.5 py-2 transition-colors ${
                loom.isAllocated
                  ? "bg-emerald-50/60 border-emerald-200/90 text-emerald-950"
                  : "bg-slate-50/70 border-slate-200 text-slate-600"
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="font-mono text-xs font-bold">#{loom.loomNumber}</span>
                <span
                  className={`h-2 w-2 rounded-full shrink-0 ${
                    loom.isAllocated ? "bg-emerald-500" : "bg-slate-300"
                  }`}
                />
              </div>
              <div className="mt-1 text-[10px] truncate font-medium">
                {loom.qualityCode || "Idle"}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Confirm Deduction Modal */}
      {confirmDeductTarget !== null && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-2xs flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl border border-slate-200 max-w-md w-full p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="h-10 w-10 rounded-full bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Deduct Circular Looms ({fleet.totalLooms} → {confirmDeductTarget})?
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  Looms{" "}
                  <strong className="font-mono text-slate-700">
                    #{confirmDeductTarget + 1}
                    {fleet.totalLooms > confirmDeductTarget + 1 ? ` – #${fleet.totalLooms}` : ""}
                  </strong>{" "}
                  will be removed from active floor sheets and allocation grids. Historical reading logs and roll records remain intact.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => setConfirmDeductTarget(null)}
                className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => applyLoomCount(confirmDeductTarget)}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold rounded-lg shadow-xs cursor-pointer disabled:opacity-50"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Confirm Deduction</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
