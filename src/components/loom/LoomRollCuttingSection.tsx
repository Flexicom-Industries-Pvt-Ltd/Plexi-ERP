"use client";

import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { toast } from "sonner";
import { useFactoryLoomsCount } from "@/hooks/useFactoryLoomsCount";
import {
  Search,
  Plus,
  Trash2,
  Copy,
  Printer,
  FileSpreadsheet,
  Scissors,
  CheckCircle2,
  Calendar,
  Clock,
  User,
  Building,
  Layers,
  Sparkles,
  X,
  ArrowRightLeft,
  Maximize2,
  Minimize2,
  Camera,
  Image as ImageIcon,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import {
  LoomRollCuttingEntryItem,
  LoomRollCuttingReportData,
  RollCuttingKpis,
  RollCuttingContractorSummary,
  RollCuttingQualitySummary,
  computeRollMeters,
  computeRollWeightsAndAvg,
  generateNextRollNumber,
  computeContractorRollSummary,
  computeQualityRollSummary,
} from "@/lib/loom/loom-roll-cutting-types";
import { exportLoomRollCuttingExcel } from "@/lib/loom/loom-roll-cutting-export";
import dynamic from "next/dynamic";
import { UniversalQualityInput } from "@/components/ui/UniversalQualityInput";
import { UniversalPersonnelInput } from "@/components/ui/UniversalPersonnelInput";
import { useProductionRealtime } from "@/hooks/useProductionRealtime";
import {
  serializeRollCuttingPayload,
  reconcileServerRollCuttingEntries,
  getRollCuttingEntryKey,
  ActiveFocusedRollCell,
} from "@/lib/loom/roll-cutting-google-docs-sync";
import {
  DEFAULT_ROLL_CUTTING_STARTER_ROWS,
  createBlankRollCuttingRow,
  ensureStarterRollCuttingRows,
  isRollCuttingRowPopulated,
  resolveNextSuggestedRollNumber,
} from "@/lib/loom/roll-cutting-helpers";
import { RealtimeSyncBadge } from "@/components/production/RealtimeSyncBadge";
import { AutoSaveStatusPill } from "@/components/production/AutoSaveStatusPill";
import { useDebouncedAutoSave } from "@/hooks/useDebouncedAutoSave";
import { getClientSession } from "@/lib/client-session";
import { useModulePermissions } from "@/components/providers/PermissionsProvider";

const LoomRollCuttingPrintModal = dynamic(
  () => import("./LoomRollCuttingPrintModal").then((m) => m.LoomRollCuttingPrintModal),
  { ssr: false }
);

const PhotoEvidenceModal = dynamic(
  () => import("@/components/tape-plant/PhotoEvidenceModal").then((m) => m.PhotoEvidenceModal),
  { ssr: false }
);

interface AvailableQuality {
  code: string;
  colorGroup: string;
  colour: string;
  denier: number | null;
  reedSpaceCm: number | null;
  size: string;
}

interface AvailableShift {
  id: string;
  name: string;
}

interface AvailableOperator {
  id: string;
  name: string;
  employeeCode?: string | null;
  section?: string | null;
  designation?: string | null;
}

interface AvailableContractor {
  id: string;
  name: string;
  code?: string | null;
  section?: string | null;
}

interface AvailableSupervisor {
  id: string;
  name: string;
  code?: string | null;
  department?: string | null;
}

export function LoomRollCuttingSection() {
  const { canWrite, canDelete } = useModulePermissions("LOOM");
  const contractorPerm = useModulePermissions(["DATA_CENTRE", "PRODUCTION", "SETTINGS"]);
  const [reportStatus, setReportStatus] = useState("DRAFT");
  const isReadOnly = !canWrite || reportStatus === "APPROVED";
  const isReadOnlyRef = useRef(isReadOnly);
  isReadOnlyRef.current = isReadOnly;
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const [search, setSearch] = useState("");
  const [selectedDate, setSelectedDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [selectedShift, setSelectedShift] = useState("Day Shift");
  const [supervisorName, setSupervisorName] = useState("");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const urlDate = params.get("date");
    const urlShift = params.get("shift");
    if (urlDate && /^\d{4}-\d{2}-\d{2}$/.test(urlDate)) setSelectedDate(urlDate);
    if (urlShift) setSelectedShift(urlShift);
  }, []);
  const [reportRemarks, setReportRemarks] = useState("");

  const [entries, setEntries] = useState<LoomRollCuttingEntryItem[]>(() =>
    ensureStarterRollCuttingRows([])
  );
  const [availableQualities, setAvailableQualities] = useState<AvailableQuality[]>([]);
  const [availableShifts, setAvailableShifts] = useState<AvailableShift[]>([]);
  const [availableOperators, setAvailableOperators] = useState<AvailableOperator[]>([]);
  const [availableContractors, setAvailableContractors] = useState<AvailableContractor[]>([]);
  const [availableSupervisors, setAvailableSupervisors] = useState<AvailableSupervisor[]>([]);
  const [loomAllocations, setLoomAllocations] = useState<Record<number, { qualityCode: string; size: string; denier: string }>>({});
  const [totalLoomsFromApi, setTotalLoomsFromApi] = useState<number | undefined>(undefined);
  const totalFactoryLooms = useFactoryLoomsCount(totalLoomsFromApi);
  const [suggestedRollNumber, setSuggestedRollNumber] = useState("ROL-202611-00001");
  const suggestedRollNumberRef = useRef("ROL-202611-00001");
  const [printModalOpen, setPrintModalOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Evidence Photo Attachment & RBAC State (Live Camera Capture vs File Upload)
  const [photoModalIndex, setPhotoModalIndex] = useState<number | null>(null);
  const [canUploadPhoto, setCanUploadPhoto] = useState<boolean>(true);
  const [canCapturePhoto, setCanCapturePhoto] = useState<boolean>(true);
  const [userRole, setUserRole] = useState<string>("");

  useEffect(() => {
    getClientSession()
      .then((session) => {
        if (!session?.user) return;
        setUserRole(session.user.role || "");
        setCanUploadPhoto(Boolean(session.user.canUploadPhoto));
        setCanCapturePhoto(
          session.user.canCapturePhoto !== undefined ? Boolean(session.user.canCapturePhoto) : true
        );
      });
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

  // Quick contractor modal state
  const [quickContractorModalOpen, setQuickContractorModalOpen] = useState(false);
  const [quickContractorName, setQuickContractorName] = useState("");
  const [quickContractorCode, setQuickContractorCode] = useState("");
  const [quickContractorPhone, setQuickContractorPhone] = useState("");
  const [quickContractorSaving, setQuickContractorSaving] = useState(false);
  const [targetEntryIndexForNewContractor, setTargetEntryIndexForNewContractor] = useState<number | null>(null);

  // Mobile Accordion state for Roll Cards
  const [expandedRolls, setExpandedRolls] = useState<Set<string>>(new Set());

  const toggleExpandRoll = (key: string) => {
    setExpandedRolls((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const expandAllRolls = () => {
    const allKeys = new Set(entries.map((e, idx) => e.id || e.rollNumber || String(idx)));
    setExpandedRolls(allKeys);
  };

  const collapseAllRolls = () => {
    setExpandedRolls(new Set());
  };

  const latestPayloadRef = useRef<any>(null);
  const lastSavedPayloadRef = useRef<string>("");
  const isInitialMountRef = useRef<boolean>(true);
  const lastUserEditTimeRef = useRef<number>(0);
  const activeFocusedCellRef = useRef<ActiveFocusedRollCell | null>(null);
  const hasUnsavedLocalEditsRef = useRef<boolean>(false);
  const deletedRollsRef = useRef<{ ids: Set<string>; numbers: Set<string> }>({
    ids: new Set(),
    numbers: new Set(),
  });
  const realtimeClientIdRef = useRef<string | undefined>(undefined);
  const broadcastSyncRef = useRef<((payload: any) => void) | null>(null);
  const markLocalEditRef = useRef<(() => void) | null>(null);

  const autoSave = useDebouncedAutoSave({
    delayMs: 500,
    onSave: async ({ keepalive }) => {
      if (isReadOnlyRef.current || !latestPayloadRef.current || isInitialMountRef.current) {
        return "skipped";
      }
      const currentPayload = latestPayloadRef.current;
      const cleanEntries = (currentPayload.entries || [])
        .filter(isRollCuttingRowPopulated)
        .map((e: any) => ({
          ...e,
          photoUrl: e.photoUrl || null,
        }));
      const serialized = serializeRollCuttingPayload(
        currentPayload.date,
        currentPayload.shiftName,
        cleanEntries,
        currentPayload
      );
      if (
        serialized === lastSavedPayloadRef.current &&
        deletedRollsRef.current.ids.size === 0 &&
        deletedRollsRef.current.numbers.size === 0
      ) {
        hasUnsavedLocalEditsRef.current = false;
        return "skipped";
      }

      const bodyStr = JSON.stringify({
        ...currentPayload,
        entries: cleanEntries,
        clientId: realtimeClientIdRef.current,
        deletedRollIds: Array.from(deletedRollsRef.current.ids),
        deletedRollNumbers: Array.from(deletedRollsRef.current.numbers),
      });

      const res = await fetch("/api/production/loom/roll-cutting", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: bodyStr,
        keepalive: keepalive && bodyStr.length <= 60000,
      });

      if (!res.ok) {
        throw new Error(`Roll cutting auto-save failed (HTTP ${res.status})`);
      }

      lastSavedPayloadRef.current = serialized;
      hasUnsavedLocalEditsRef.current = false;
      deletedRollsRef.current.ids.clear();
      deletedRollsRef.current.numbers.clear();
      broadcastSyncRef.current?.({
        action: "SAVE",
        date: currentPayload.date,
        shift: currentPayload.shiftName,
      });
      return "saved";
    },
  });

  const autoSaving = autoSave.isAutoSaving;
  const lastAutoSavedAt = autoSave.lastAutoSavedAt;
  const autoSaveResetRef = useRef(autoSave.reset);
  autoSaveResetRef.current = autoSave.reset;

  // Fetch report data with 3-way Google Docs-grade reconciliation
  const fetchData = useCallback(async () => {
    if (isInitialMountRef.current) {
      setLoading(true);
    }
    try {
      const params = new URLSearchParams({
        date: selectedDate,
        shiftName: selectedShift,
        _t: String(Date.now()),
      });
      if (search) params.set("search", search);

      const res = await fetch(`/api/production/loom/roll-cutting?${params.toString()}`, {
        cache: "no-store",
        headers: { Pragma: "no-cache" },
      });

      if (!res.ok) throw new Error("Failed to load Roll Cutting Report");
      const json = await res.json();

      const report = json.report || {};
      const fetchedEntries: LoomRollCuttingEntryItem[] = json.entries || [];
      const supName = report.supervisorName || "";
      const status = report.status || "DRAFT";
      const remarks = report.remarks || "";

      setAvailableQualities(json.availableQualities || []);
      setAvailableShifts(json.availableShifts || []);
      setAvailableOperators(json.availableOperators || []);
      setAvailableContractors(json.availableContractors || []);
      setAvailableSupervisors(json.availableSupervisors || []);
      setLoomAllocations(json.loomAllocations || {});
      if (typeof json.kpis?.totalLooms === "number") {
        setTotalLoomsFromApi(json.kpis.totalLooms);
      }
      if (json.suggestedNextRollNumber) {
        suggestedRollNumberRef.current = json.suggestedNextRollNumber;
        setSuggestedRollNumber(json.suggestedNextRollNumber);
      }

      if (isInitialMountRef.current) {
        setSupervisorName(supName);
        setReportStatus(status);
        setReportRemarks(remarks);
        setEntries(ensureStarterRollCuttingRows(fetchedEntries));

        const initialPayload = {
          action: "SAVE_REPORT",
          date: selectedDate,
          shiftName: selectedShift,
          supervisorName: supName,
          status,
          remarks,
          entries: fetchedEntries,
        };
        latestPayloadRef.current = initialPayload;
        lastSavedPayloadRef.current = serializeRollCuttingPayload(
          selectedDate,
          selectedShift,
          fetchedEntries,
          { supervisorName: supName, status, remarks }
        );
        autoSaveResetRef.current(fetchedEntries.length > 0 || report.updatedAt ? new Date(report.updatedAt || Date.now()) : null);
        isInitialMountRef.current = false;
      } else {
        // Reconcile server data isolating active focused cell typing (exclude untouched starter blanks)
        setEntries((currentLocal) => {
          const deletedKeys = new Set<string>([
            ...Array.from(deletedRollsRef.current.ids),
            ...Array.from(deletedRollsRef.current.numbers),
          ]);
          const localPopulated = currentLocal.filter(isRollCuttingRowPopulated);
          const reconciled = reconcileServerRollCuttingEntries(
            localPopulated,
            fetchedEntries,
            activeFocusedCellRef.current,
            deletedKeys
          );

          if (!hasUnsavedLocalEditsRef.current) {
            setSupervisorName((s) => supName || s);
            setReportStatus((st) => status || st);
            setReportRemarks((r) => remarks || r);

            lastSavedPayloadRef.current = serializeRollCuttingPayload(
              selectedDate,
              selectedShift,
              reconciled,
              { supervisorName: supName, status, remarks }
            );
          }

          return ensureStarterRollCuttingRows(reconciled);
        });
      }
    } catch {
      toast.error("Failed to load Roll Cutting Report");
    } finally {
      setLoading(false);
    }
  }, [selectedDate, selectedShift, search]);

  useEffect(() => {
    isInitialMountRef.current = true;
    hasUnsavedLocalEditsRef.current = false;
    deletedRollsRef.current.ids.clear();
    deletedRollsRef.current.numbers.clear();
    autoSaveResetRef.current(null);
    fetchData();
  }, [fetchData]);

  const realtime = useProductionRealtime({
    module: "loom",
    sheet: "roll-cutting",
    date: selectedDate,
    shift: selectedShift,
    onSync: (event) => {
      // Echo suppression: ignore broadcasts generated by our own client
      if (event?.clientId && event.clientId === realtimeClientIdRef.current) return;
      if (
        !autoSave.isAutoSaving &&
        !autoSave.isDirtyRef.current &&
        Date.now() - lastUserEditTimeRef.current >= 3500
      ) {
        fetchData();
      }
    },
  });

  realtimeClientIdRef.current = realtime.clientId;
  broadcastSyncRef.current = realtime.broadcastSync;
  markLocalEditRef.current = realtime.markLocalEdit;

  // Google Docs-grade sleep wake-up and tab backgrounding catch-up
  useEffect(() => {
    const handleVisibilityOrFocus = () => {
      if (
        typeof document !== "undefined" &&
        document.visibilityState === "visible" &&
        !autoSave.isAutoSaving &&
        !autoSave.isDirtyRef.current &&
        Date.now() - lastUserEditTimeRef.current >= 2500
      ) {
        fetchData();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityOrFocus);
    window.addEventListener("focus", handleVisibilityOrFocus);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
      window.removeEventListener("focus", handleVisibilityOrFocus);
    };
  }, [fetchData, autoSave.isAutoSaving, autoSave.isDirtyRef]);

  const setFocusedCell = useCallback((rollKey: string, field: string) => {
    activeFocusedCellRef.current = { rollKey, field };
  }, []);

  const clearFocusedCell = useCallback(() => {
    activeFocusedCellRef.current = null;
    if (autoSave.isDirtyRef.current) {
      void autoSave.flush();
    }
  }, [autoSave.flush, autoSave.isDirtyRef]);

  const populatedEntries = useMemo(
    () => entries.filter(isRollCuttingRowPopulated),
    [entries]
  );

  // Sync latestPayloadRef (populated entries only) and schedule debounced auto-save
  useEffect(() => {
    if (loading || isInitialMountRef.current) return;

    const payload = {
      action: "SAVE_REPORT",
      date: selectedDate,
      shiftName: selectedShift,
      supervisorName,
      status: reportStatus,
      remarks: reportRemarks,
      entries: populatedEntries,
    };

    latestPayloadRef.current = payload;
    const serialized = serializeRollCuttingPayload(
      selectedDate,
      selectedShift,
      populatedEntries,
      payload
    );
    if (
      serialized === lastSavedPayloadRef.current &&
      deletedRollsRef.current.ids.size === 0 &&
      deletedRollsRef.current.numbers.size === 0
    ) {
      return;
    }

    autoSave.markDirtyAndSchedule();
  }, [
    populatedEntries,
    selectedDate,
    selectedShift,
    supervisorName,
    reportStatus,
    reportRemarks,
    loading,
    autoSave.markDirtyAndSchedule,
  ]);

  // Live KPI Calculations (computed from populated/saved rolls only, ignoring untouched starter blanks)
  const kpis: RollCuttingKpis = useMemo(() => {
    const totalRollsCount = populatedEntries.length;
    const totalMeters = Math.round(populatedEntries.reduce((s, e) => s + (Number(e.meter) || 0), 0) * 100) / 100;
    const totalGrossWtKg = Math.round(populatedEntries.reduce((s, e) => s + (Number(e.grossWeightKg) || 0), 0) * 100) / 100;
    const totalTareWtKg = Math.round(
      populatedEntries.reduce((s, e) => {
        const tareVal = e.tareWeightKg !== "" && e.tareWeightKg !== null && e.tareWeightKg !== undefined
          ? (!isNaN(Number(e.tareWeightKg)) ? Number(e.tareWeightKg) : 1.2)
          : 1.2;
        return s + tareVal;
      }, 0) * 100
    ) / 100;
    const totalNettWtKg = Math.round(populatedEntries.reduce((s, e) => s + (Number(e.nettWeightKg) || 0), 0) * 100) / 100;
    const averageWeightPerMeter = totalMeters > 0 && totalNettWtKg > 0
      ? Math.round(((totalNettWtKg * 1000) / totalMeters) * 10) / 10
      : 0;
    const uniqueLooms = new Set(populatedEntries.map((e) => Number(e.loomNumber)).filter(Boolean));

    return {
      totalRollsCount,
      totalMeters,
      totalGrossWtKg,
      totalTareWtKg,
      totalNettWtKg,
      averageWeightPerMeter,
      activeLoomsCount: uniqueLooms.size,
    };
  }, [populatedEntries]);

  // Real-time Summaries (Contractor-wise & Quality-wise)
  const contractorSummary: RollCuttingContractorSummary[] = useMemo(() => {
    return computeContractorRollSummary(populatedEntries);
  }, [populatedEntries]);

  const qualitySummary: RollCuttingQualitySummary[] = useMemo(() => {
    return computeQualityRollSummary(populatedEntries);
  }, [populatedEntries]);

  // Handle entry field update with live recalculation
  const handleUpdateEntry = (index: number, field: keyof LoomRollCuttingEntryItem, value: any) => {
    lastUserEditTimeRef.current = Date.now();
    hasUnsavedLocalEditsRef.current = true;
    realtime.markLocalEdit();
    setEntries((prev) => {
      const copy = [...prev];
      const current = { ...copy[index], [field]: value };

      if (!current.id && !current.rollNumber && isRollCuttingRowPopulated(current)) {
        const { assignedRollNumber, nextSuggestedRollNumber } = resolveNextSuggestedRollNumber(
          copy,
          suggestedRollNumberRef.current,
          selectedDate
        );
        current.rollNumber = assignedRollNumber;
        suggestedRollNumberRef.current = nextSuggestedRollNumber;
        if (!current.contractor && availableContractors[0]?.name) {
          current.contractor = availableContractors[0].name;
        }
        if (!current.supervisorSign && supervisorName) {
          current.supervisorSign = supervisorName;
        }
      }

      if (field === "loomNumber") {
        const loomNum = Number(value);
        current.loomNumber = isNaN(loomNum) ? 0 : loomNum;
        const alloc = loomAllocations[loomNum];
        if (alloc && alloc.qualityCode) {
          current.qualityType = alloc.qualityCode;
          if (alloc.size) {
            current.size = alloc.size;
          }
        } else if (loomNum >= 1 && loomNum <= totalFactoryLooms) {
          // Asynchronously query live Loom Summary if allocation wasn't preloaded
          fetch(`/api/production/loom/summary?loomNumber=${loomNum}`)
            .then((res) => (res.ok ? res.json() : null))
            .then((data) => {
              if (data?.allLoomSummaries) {
                const matched = data.allLoomSummaries.find((l: any) => l.loomNumber === loomNum);
                if (matched?.activeRecipe) {
                  setLoomAllocations((prev) => ({
                    ...prev,
                    [loomNum]: {
                      qualityCode: matched.activeRecipe,
                      size: matched.size || "",
                      denier: matched.denier ? String(matched.denier) : "",
                    },
                  }));
                  setEntries((prevEntries) => {
                    const next = [...prevEntries];
                    if (next[index] && next[index].loomNumber === loomNum) {
                      next[index] = {
                        ...next[index],
                        qualityType: matched.activeRecipe,
                        size: matched.size || next[index].size,
                      };
                    }
                    return next;
                  });
                }
              }
            })
            .catch(() => {});
        }
      }

      if (field === "qualityType") {
        const qObj = availableQualities.find((q) => q.code === value);
        if (qObj && qObj.size) {
          current.size = qObj.size;
        }
      }

      const init = current.initialReading !== "" && current.initialReading !== undefined && current.initialReading !== null
        ? current.initialReading
        : 0;
      const final = current.finalReading !== "" && current.finalReading !== undefined && current.finalReading !== null
        ? current.finalReading
        : 0;
      current.meter = computeRollMeters(init, final);

      const gross = current.grossWeightKg !== "" && current.grossWeightKg !== undefined && current.grossWeightKg !== null
        ? current.grossWeightKg
        : 0;
      const tare = current.tareWeightKg !== "" && current.tareWeightKg !== undefined && current.tareWeightKg !== null
        ? current.tareWeightKg
        : 1.2;

      const { nettWeightKg, avgWeightPerMeter } = computeRollWeightsAndAvg(
        current.meter,
        gross,
        tare
      );
      current.nettWeightKg = nettWeightKg;
      current.avgWeightPerMeter = avgWeightPerMeter;

      copy[index] = current;
      return copy;
    });
  };

  // Quick Register Contractor Handler
  const handleCreateQuickContractor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickContractorName.trim()) {
      toast.error("Contractor name is required");
      return;
    }

    setQuickContractorSaving(true);
    try {
      const res = await fetch("/api/data-centre/contractors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: quickContractorName.trim(),
          code: quickContractorCode.trim() ? quickContractorCode.trim().toUpperCase() : undefined,
          phone: quickContractorPhone.trim() || undefined,
          section: "LOOM",
          isActive: true,
        }),
      });

      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to register contractor");

      const newC: AvailableContractor = {
        id: json.id,
        name: json.name,
        code: json.code,
        section: json.section,
      };

      setAvailableContractors((prev) => [...prev, newC]);
      toast.success(`Contractor "${newC.name}" registered`);

      if (targetEntryIndexForNewContractor !== null) {
        handleUpdateEntry(targetEntryIndexForNewContractor, "contractor", newC.name);
      }

      setQuickContractorName("");
      setQuickContractorCode("");
      setQuickContractorPhone("");
      setTargetEntryIndexForNewContractor(null);
      setQuickContractorModalOpen(false);
    } catch (err: any) {
      toast.error(err.message || "Failed to register contractor");
    } finally {
      setQuickContractorSaving(false);
    }
  };

  // Add new roll entry (fills first untouched starter row if available, otherwise appends)
  const handleAddEntry = async () => {
    if (isReadOnly) return;
    hasUnsavedLocalEditsRef.current = true;
    const lastPopulated = populatedEntries[populatedEntries.length - 1];
    let nextRoll = suggestedRollNumberRef.current || suggestedRollNumber;
    try {
      const res = await fetch(`/api/production/loom/roll-cutting?action=next-roll&date=${selectedDate}`);
      if (res.ok) {
        const data = await res.json();
        if (data.rollNumber) {
          nextRoll = data.rollNumber;
        }
      }
    } catch {
      nextRoll = generateNextRollNumber(lastPopulated?.rollNumber || suggestedRollNumberRef.current, selectedDate);
    }

    const resolved = resolveNextSuggestedRollNumber(entries, nextRoll, selectedDate);
    nextRoll = resolved.assignedRollNumber;

    const defaultLoom = lastPopulated ? (Number(lastPopulated.loomNumber) % totalFactoryLooms) + 1 : 1;
    const alloc = loomAllocations[defaultLoom];

    const newEntry: LoomRollCuttingEntryItem = {
      sequence: entries.length + 1,
      rollNumber: nextRoll,
      loomNumber: defaultLoom,
      size: alloc?.size || lastPopulated?.size || "490",
      qualityType: alloc?.qualityCode || lastPopulated?.qualityType || availableQualities[0]?.code || "Mahal/LPP/W",
      contractor: lastPopulated?.contractor || (availableContractors[0]?.name || ""),
      initialReading: "",
      finalReading: "",
      meter: 0,
      grossWeightKg: "",
      tareWeightKg: 1.2,
      nettWeightKg: 0,
      avgWeightPerMeter: 0,
      supervisorSign: supervisorName,
      remarks: "",
      photoUrl: null,
    };

    suggestedRollNumberRef.current = resolved.nextSuggestedRollNumber;
    setSuggestedRollNumber(resolved.nextSuggestedRollNumber);
    setEntries((prev) => {
      const firstBlankIdx = prev.findIndex((e) => !isRollCuttingRowPopulated(e));
      if (firstBlankIdx !== -1) {
        const next = [...prev];
        next[firstBlankIdx] = { ...newEntry, sequence: firstBlankIdx + 1 };
        return next;
      }
      return [...prev, { ...newEntry, sequence: prev.length + 1 }];
    });
    setExpandedRolls((prev) => new Set(prev).add(nextRoll));
    markLocalEditRef.current?.();
  };

  // Duplicate an entry
  const handleDuplicateEntry = async (index: number) => {
    if (isReadOnly) return;
    hasUnsavedLocalEditsRef.current = true;
    const target = entries[index];
    let nextRoll = generateNextRollNumber(suggestedRollNumberRef.current || target.rollNumber, selectedDate);
    try {
      const res = await fetch(`/api/production/loom/roll-cutting?action=next-roll&date=${selectedDate}`);
      if (res.ok) {
        const data = await res.json();
        if (data.rollNumber) {
          nextRoll = data.rollNumber;
        }
      }
    } catch {
      // fallback
    }

    const newEntry: LoomRollCuttingEntryItem = {
      ...target,
      id: undefined,
      sequence: entries.length + 1,
      rollNumber: nextRoll,
      contractor: target.contractor || "",
      initialReading: target.finalReading,
      finalReading: target.finalReading,
      meter: 0,
      grossWeightKg: "",
      tareWeightKg: target.tareWeightKg !== undefined ? target.tareWeightKg : 1.2,
      nettWeightKg: 0,
      avgWeightPerMeter: 0,
      photoUrl: null, // Always require fresh photo for physical evidence
    };
    const nextRollCandidate = generateNextRollNumber(nextRoll, selectedDate);
    suggestedRollNumberRef.current = nextRollCandidate;
    setEntries((prev) => [...prev, newEntry]);
    setSuggestedRollNumber(nextRollCandidate);
    toast.success(`Duplicated entry #${index + 1} with Roll #${nextRoll}`);
    markLocalEditRef.current?.();
  };

  // Delete an entry
  const handleDeleteEntry = (index: number) => {
    if (isReadOnly) return;
    hasUnsavedLocalEditsRef.current = true;
    const target = entries[index];
    if (target) {
      if (target.id) deletedRollsRef.current.ids.add(target.id);
      if (target.rollNumber) deletedRollsRef.current.numbers.add(target.rollNumber);
    }
    setEntries((prev) => {
      const filtered = prev.filter((_, i) => i !== index);
      return ensureStarterRollCuttingRows(
        filtered,
        filtered.length === 0 ? DEFAULT_ROLL_CUTTING_STARTER_ROWS : 0
      );
    });
    if (isRollCuttingRowPopulated(target)) {
      toast.info("Roll cutting entry removed");
      markLocalEditRef.current?.();
    }
  };

  // Submit Report & Sync to Roll Stock
  const handleSubmitReport = async () => {
    if (isReadOnly) return;
    if (populatedEntries.length === 0) {
      toast.error("Please fill at least one roll cutting entry before submitting");
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        action: "SAVE_REPORT",
        date: selectedDate,
        shiftName: selectedShift,
        supervisorName,
        status: "SUBMITTED",
        remarks: reportRemarks,
        entries: populatedEntries.map((e) => ({
          ...e,
          photoUrl: e.photoUrl || null,
        })),
        clientId: realtime.clientId,
        deletedRollIds: Array.from(deletedRollsRef.current.ids),
        deletedRollNumbers: Array.from(deletedRollsRef.current.numbers),
      };

      const res = await fetch("/api/production/loom/roll-cutting", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to submit report");

      setReportStatus("SUBMITTED");
      lastSavedPayloadRef.current = serializeRollCuttingPayload(
        selectedDate,
        selectedShift,
        populatedEntries,
        payload
      );
      hasUnsavedLocalEditsRef.current = false;
      deletedRollsRef.current.ids.clear();
      deletedRollsRef.current.numbers.clear();
      autoSave.reset(new Date());
      broadcastSyncRef.current?.({ action: "SUBMIT", date: selectedDate, shift: selectedShift });
      toast.success("Daily Roll Cutting Report submitted and synced to Roll Stock!");
    } catch (err: any) {
      toast.error(err.message || "Failed to submit report");
    } finally {
      setSubmitting(false);
    }
  };

  const reportDataForPrint: LoomRollCuttingReportData = {
    date: selectedDate,
    shiftName: selectedShift,
    supervisorName,
    preparedBy: supervisorName,
    status: reportStatus,
    remarks: reportRemarks,
    totalRollsCount: kpis.totalRollsCount,
    totalMeters: kpis.totalMeters,
    totalGrossWtKg: kpis.totalGrossWtKg,
    totalTareWtKg: kpis.totalTareWtKg,
    totalNettWtKg: kpis.totalNettWtKg,
    averageWeightPerMeter: kpis.averageWeightPerMeter,
  };

  return (
    <div className="space-y-6">
      {/* DESKTOP VIEW (100% PRESERVED) */}
      <div className="hidden md:block space-y-6">
        {/* Header Banner — Fixed Status Strip Decoupled from Non-Wrapping Action Buttons (Zero CLS) */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b pb-5">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-sky-500/10 text-sky-600 dark:text-sky-400 shrink-0">
              <Scissors className="w-6 h-6" />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground flex items-center gap-3 flex-wrap">
                <span>Daily Loom Roll Cutting Report</span>
                <span className={`text-xs font-semibold px-2.5 py-0.5 rounded-full border shrink-0 ${
                  reportStatus === "SUBMITTED" || reportStatus === "APPROVED"
                    ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20"
                    : "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20"
                }`}>
                  {reportStatus}
                </span>
              </h1>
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
              autoSaving={autoSaving}
              lastAutoSavedAt={lastAutoSavedAt}
              saveError={autoSave.autoSaveError}
              onRetry={() => {
                void autoSave.flush();
              }}
            />
          </div>

          <div className="flex items-center justify-end gap-2 whitespace-nowrap shrink-0">
            <button
              onClick={() => exportLoomRollCuttingExcel({ report: reportDataForPrint, entries: populatedEntries, kpis })}
              disabled={populatedEntries.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 transition-colors cursor-pointer shadow-xs disabled:opacity-50"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              Excel
            </button>

            <button
              onClick={() => setPrintModalOpen(true)}
              disabled={populatedEntries.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border bg-card hover:bg-muted text-foreground transition-colors cursor-pointer shadow-xs disabled:opacity-50"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Preview
            </button>

            {!isReadOnly && (
              <button
                onClick={handleSubmitReport}
                disabled={submitting || loading || populatedEntries.length === 0}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground transition-colors cursor-pointer shadow-xs disabled:opacity-50"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {submitting ? "Submitting..." : "Submit & Sync Roll Stock"}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Filter & Sheet Meta Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 p-4 rounded-xl bg-card border shadow-xs">
        <div>
          <label className="text-xs font-semibold text-muted-foreground flex items-center gap-1.5 mb-1.5">
            <Calendar className="w-3.5 h-3.5" /> Date
          </label>
          <input
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="w-full text-xs font-mono px-3 py-2 rounded-lg border bg-background text-foreground focus:ring-2 focus:ring-primary/20 outline-hidden"
          />
        </div>

        <div>
          <label className="text-xs font-semibold text-muted-foreground flex items-center gap-1.5 mb-1.5">
            <Clock className="w-3.5 h-3.5" /> Shift
          </label>
          <select
            value={selectedShift}
            onChange={(e) => setSelectedShift(e.target.value)}
            className="w-full text-xs font-medium px-3 py-2 rounded-lg border bg-background text-foreground focus:ring-2 focus:ring-primary/20 outline-hidden cursor-pointer"
          >
            <option value="Day Shift">Day Shift (08:00 - 20:00)</option>
            <option value="Night Shift">Night Shift (20:00 - 08:00)</option>
            <option value="Shift A">Shift A</option>
            <option value="Shift B">Shift B</option>
            {availableShifts.map((s) => (
              <option key={s.id} value={s.name}>
                {s.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="text-xs font-semibold text-muted-foreground flex items-center gap-1.5 mb-1.5">
            <User className="w-3.5 h-3.5" /> Entering Supervisor
          </label>
          <select
            value={supervisorName}
            disabled={isReadOnly}
            onChange={(e) => setSupervisorName(e.target.value)}
            className="w-full text-xs font-medium px-3 py-2 rounded-lg border bg-background text-foreground focus:ring-2 focus:ring-primary/20 outline-hidden cursor-pointer disabled:opacity-60"
          >
            <option value="">— Select Supervisor —</option>
            {availableSupervisors.map((s) => (
              <option key={s.id} value={s.name}>
                {s.name} {s.code ? `(${s.code})` : ""} {s.department ? `• ${s.department}` : ""}
              </option>
            ))}
            {supervisorName && !availableSupervisors.some((s) => s.name === supervisorName) && (
              <option value={supervisorName}>{supervisorName} (Custom)</option>
            )}
          </select>
        </div>

        <div>
          <label className="text-xs font-semibold text-muted-foreground flex items-center gap-1.5 mb-1.5">
            <Search className="w-3.5 h-3.5" /> Quick Filter
          </label>
          <input
            type="text"
            placeholder="Filter roll #, loom #, quality, contractor..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full text-xs px-3 py-2 rounded-lg border bg-background text-foreground focus:ring-2 focus:ring-primary/20 outline-hidden"
          />
        </div>
      </div>

      {/* KPI Highlight Summary Bento */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
        <div className="p-4 rounded-xl border bg-card shadow-xs">
          <span className="text-[11px] font-medium text-muted-foreground block">Total Rolls Cut</span>
          <div className="flex items-baseline justify-between mt-1">
            <span className="text-2xl font-bold font-mono text-foreground">{kpis.totalRollsCount}</span>
            <span className="text-xs text-muted-foreground font-medium">{kpis.activeLoomsCount} Looms</span>
          </div>
        </div>

        <div className="p-4 rounded-xl border bg-card shadow-xs">
          <span className="text-[11px] font-medium text-muted-foreground block">Total Cut Length</span>
          <div className="flex items-baseline justify-between mt-1">
            <span className="text-2xl font-bold font-mono text-sky-600 dark:text-sky-400">
              {kpis.totalMeters.toLocaleString()}
            </span>
            <span className="text-xs text-muted-foreground">meters</span>
          </div>
        </div>

        <div className="p-4 rounded-xl border bg-card shadow-xs">
          <span className="text-[11px] font-medium text-muted-foreground block">Total Nett Weight</span>
          <div className="flex items-baseline justify-between mt-1">
            <span className="text-2xl font-bold font-mono text-emerald-600 dark:text-emerald-400">
              {kpis.totalNettWtKg.toFixed(2)}
            </span>
            <span className="text-xs text-muted-foreground">kg</span>
          </div>
        </div>

        <div className="p-4 rounded-xl border bg-card shadow-xs">
          <span className="text-[11px] font-medium text-muted-foreground block">Avg Linear Mass</span>
          <div className="flex items-baseline justify-between mt-1">
            <span className="text-2xl font-bold font-mono text-purple-600 dark:text-purple-400">
              {kpis.averageWeightPerMeter.toFixed(1)}
            </span>
            <span className="text-xs text-muted-foreground">g/m</span>
          </div>
        </div>
      </div>

      {/* Real-Time Live Breakdowns: Contractor-Wise & Quality-Wise */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Contractor-Wise Live Roll Count */}
        <div className="p-4 rounded-xl border bg-card shadow-xs">
          <div className="flex items-center justify-between pb-3 border-b">
            <div className="flex items-center gap-2">
              <Building className="w-4 h-4 text-sky-600 dark:text-sky-400" />
              <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
                Contractor-Wise Roll Breakdown
              </h3>
            </div>
            <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/20">
              {contractorSummary.length} Active {contractorSummary.length === 1 ? "Entity" : "Entities"}
            </span>
          </div>

          <div className="mt-3 divide-y divide-border/50">
            {contractorSummary.length > 0 ? (
              contractorSummary.map((c) => (
                <div key={c.contractor} className="py-2 flex items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-semibold text-foreground truncate">{c.contractor}</span>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-mono text-muted-foreground">
                      {c.totalMeters.toLocaleString()} m
                    </span>
                    <span className="px-2 py-0.5 rounded-md font-mono font-bold bg-muted text-foreground">
                      {c.rollsCount} {c.rollsCount === 1 ? "roll" : "rolls"}
                    </span>
                  </div>
                </div>
              ))
            ) : (
              <p className="text-xs text-muted-foreground py-3 text-center italic">
                Add entries to see live contractor-wise roll distribution.
              </p>
            )}
          </div>
        </div>

        {/* Quality-Wise Live Roll Count */}
        <div className="p-4 rounded-xl border bg-card shadow-xs">
          <div className="flex items-center justify-between pb-3 border-b">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-purple-600 dark:text-purple-400" />
              <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
                Quality-Wise Roll Breakdown
              </h3>
            </div>
            <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-purple-500/10 text-purple-600 dark:text-purple-400 border border-purple-500/20">
              {qualitySummary.length} {qualitySummary.length === 1 ? "Quality" : "Qualities"} Running
            </span>
          </div>

          <div className="mt-3 divide-y divide-border/50">
            {qualitySummary.length > 0 ? (
              qualitySummary.map((q) => (
                <div key={q.qualityType} className="py-2 flex items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-semibold text-foreground truncate">{q.qualityType}</span>
                    <span className="text-[10px] text-purple-600 dark:text-purple-400 font-mono">
                      ({q.avgWeightPerMeter.toFixed(1)} g/m)
                    </span>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-mono text-muted-foreground">
                      {q.totalMeters.toLocaleString()} m
                    </span>
                    <span className="px-2 py-0.5 rounded-md font-mono font-bold bg-muted text-foreground">
                      {q.rollsCount} {q.rollsCount === 1 ? "roll" : "rolls"}
                    </span>
                  </div>
                </div>
              ))
            ) : (
              <p className="text-xs text-muted-foreground py-3 text-center italic">
                Add entries to see live quality-wise roll distribution.
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Interactive Daily Floor Form Table */}
      <div
        className={
          isFullscreen
            ? "fixed inset-0 z-50 bg-background flex flex-col p-4 md:p-6 shadow-2xl overflow-hidden"
            : "rounded-xl border bg-card shadow-sm overflow-hidden"
        }
      >
        <div className="px-5 py-3.5 border-b bg-muted/40 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            {/* Top-Left Fullscreen Expand / Collapse button */}
            <button
              type="button"
              onClick={() => setIsFullscreen(!isFullscreen)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-lg border bg-background hover:bg-muted text-foreground transition-all shadow-2xs cursor-pointer active:scale-95"
              title={isFullscreen ? "Collapse back to normal view (Esc)" : "Expand sheet to fullscreen"}
            >
              {isFullscreen ? (
                <>
                  <Minimize2 className="w-3.5 h-3.5 text-sky-500" />
                  <span>Collapse</span>
                </>
              ) : (
                <>
                  <Maximize2 className="w-3.5 h-3.5 text-sky-500" />
                  <span>Expand</span>
                </>
              )}
            </button>

            <div className="p-1.5 rounded-md bg-sky-500/10 text-sky-600 dark:text-sky-400">
              <Scissors className="w-4 h-4" />
            </div>
            <div className="flex items-center gap-2">
              <h3 className="font-bold text-sm text-foreground">Floor Roll Cut Log Entries</h3>
              <span className="text-xs font-mono font-semibold px-2 py-0.5 rounded-full bg-muted text-foreground border border-border/60">
                {populatedEntries.length} {populatedEntries.length === 1 ? "roll" : "rolls"}
              </span>
            </div>
            <span className="hidden md:inline-flex items-center gap-1.5 text-xs text-muted-foreground border-l pl-3 ml-1">
              <ArrowRightLeft className="w-3.5 h-3.5 text-sky-500" />
              Scroll horizontally to view & edit all 16 floor columns
            </span>
          </div>

          {!isReadOnly && (
            <button
              onClick={handleAddEntry}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground transition-colors cursor-pointer shadow-xs"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Roll Row
            </button>
          )}
        </div>

        <div className={isFullscreen ? "overflow-x-auto overflow-y-auto flex-1 border rounded-lg bg-card" : "overflow-x-auto min-h-[300px]"}>
          <fieldset disabled={isReadOnly} className="border-0 p-0 m-0 min-w-0 block">
          <table className="w-full text-xs text-left border-collapse min-w-[2200px]">
            <thead>
              <tr className="bg-slate-100 border-b border-slate-200 text-xs font-bold uppercase tracking-wider text-slate-700">
                <th className="p-3 text-center border-r border-slate-200 w-14 min-w-[56px] text-slate-700 font-bold">S.No.</th>
                <th className="p-3 border-r border-slate-200 w-44 min-w-[170px] text-center text-slate-700 font-bold">Roll No.</th>
                <th className="p-3 border-r border-slate-200 w-28 min-w-[100px] text-center text-slate-700 font-bold">Photo</th>
                <th className="p-3 border-r border-slate-200 w-32 min-w-[120px] text-center text-slate-700 font-bold">Loom #</th>
                <th className="p-3 border-r border-slate-200 w-28 min-w-[100px] text-center text-slate-700 font-bold">Size (mm)</th>
                <th className="p-3 border-r border-slate-200 w-80 min-w-[300px] text-slate-700 font-bold">Quality Code</th>
                <th className="p-3 border-r border-slate-200 w-64 min-w-[240px] text-slate-700 font-bold">Contractor</th>
                <th className="p-3 border-r border-slate-200 w-32 min-w-[120px] text-right text-slate-700 font-bold">Init Reading</th>
                <th className="p-3 border-r border-slate-200 w-32 min-w-[120px] text-right text-slate-700 font-bold">Final Reading</th>
                <th className="p-3 border-r border-slate-200 w-28 min-w-[110px] text-right bg-slate-200/70 text-slate-900 font-extrabold">Meter</th>
                <th className="p-3 border-r border-slate-200 w-32 min-w-[120px] text-right text-slate-700 font-bold">Gross Wt (kg)</th>
                <th className="p-3 border-r border-slate-200 w-28 min-w-[100px] text-right text-slate-600 font-bold">Tare (kg)</th>
                <th className="p-3 border-r border-slate-200 w-32 min-w-[120px] text-right font-extrabold text-emerald-800 bg-emerald-100/70">Nett (kg)</th>
                <th className="p-3 border-r border-slate-200 w-28 min-w-[110px] text-right text-purple-800 font-extrabold bg-purple-100/70">Avg (g/m)</th>
                <th className="p-3 border-r border-slate-200 w-44 min-w-[160px] text-center text-slate-700 font-bold">Sup. Sign</th>
                <th className="p-3 border-r border-slate-200 w-64 min-w-[220px] text-slate-700 font-bold">Remarks</th>
                <th className="p-3 text-center border-slate-200 w-28 min-w-[100px] text-slate-700 font-bold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60 font-sans">
              {entries.map((entry, idx) => (
                  <tr key={entry.id || `roll-row-${idx}`} className="hover:bg-muted/30 transition-colors group">
                    {/* S.No */}
                    <td className="p-2.5 text-center border-r font-mono text-muted-foreground font-bold text-xs">
                      {idx + 1}
                    </td>

                    {/* Roll No - Immutable System Generated Badge */}
                    <td className="p-2 border-r text-center font-mono">
                      <div className="flex items-center justify-center">
                        <span
                          data-testid={`roll-number-badge-${idx}`}
                          className={`inline-flex items-center px-2.5 py-1 text-xs font-bold font-mono tracking-tight border rounded-md shadow-2xs select-all ${
                            entry.rollNumber
                              ? "bg-slate-100 text-slate-800 border-slate-300"
                              : "bg-slate-50 text-slate-400 border-dashed border-slate-200 italic font-medium"
                          }`}
                          title={
                            entry.rollNumber
                              ? "System-Generated Unique Roll Number (Immutable)"
                              : "Auto-assigns sequential Roll Number as soon as you enter data"
                          }
                        >
                          {entry.rollNumber || "Auto on entry"}
                        </span>
                      </div>
                    </td>

                    {/* Evidence Photo Attachment Column */}
                    <td className="p-2 border-r text-center">
                      {entry.photoUrl ? (
                        <div className="flex items-center justify-center gap-1">
                          <button
                            type="button"
                            onClick={() => setPhotoModalIndex(idx)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-300 rounded-md text-[11px] font-bold transition-all cursor-pointer shadow-2xs"
                            title="View / Replace Evidence Photo"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                            <span>Photo</span>
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setPhotoModalIndex(idx)}
                          className="inline-flex items-center gap-1 px-2 py-1 bg-slate-50 hover:bg-sky-50 text-slate-600 hover:text-sky-700 border border-slate-200 hover:border-sky-300 rounded-md text-[11px] font-medium transition-all cursor-pointer shadow-2xs"
                          title="Attach Scale Reading / Physical Roll Evidence Photo"
                        >
                          <Camera className="h-3.5 w-3.5 text-slate-400" />
                          <span>+ Photo</span>
                        </button>
                      )}
                    </td>

                    {/* Loom No - Fast Typing Input with Datalist */}
                    <td className="p-2 border-r">
                      <input
                        type="number"
                        min={1}
                        max={totalFactoryLooms}
                        list="roll-cutting-loom-options"
                        value={entry.loomNumber || ""}
                        onChange={(e) => {
                          const val = e.target.value === "" ? 0 : Number(e.target.value);
                          handleUpdateEntry(idx, "loomNumber", val);
                        }}
                        onFocus={() => setFocusedCell(entry.id || entry.rollNumber || String(idx), "loomNumber")}
                        onBlur={(e) => {
                          const val = Number(e.target.value);
                          if (!isNaN(val) && val >= 1 && val <= totalFactoryLooms) {
                            handleUpdateEntry(idx, "loomNumber", val);
                          }
                          clearFocusedCell();
                        }}
                        className="w-full text-xs font-mono font-bold text-center px-3 py-2 rounded-lg border bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border-sky-300 dark:border-sky-800 focus:ring-2 focus:ring-sky-500/20 outline-hidden shadow-2xs"
                        placeholder={`1-${totalFactoryLooms}`}
                        title={`Type Loom # (1-${totalFactoryLooms}) - Quality and specs auto-populate instantly`}
                      />
                    </td>

                    {/* Size */}
                    <td className="p-2 border-r">
                      <input
                        type="text"
                        value={entry.size || ""}
                        onChange={(e) => handleUpdateEntry(idx, "size", e.target.value)}
                        onFocus={() => setFocusedCell(entry.id || entry.rollNumber || String(idx), "size")}
                        onBlur={clearFocusedCell}
                        className="w-full text-xs font-mono font-bold text-center px-2 py-2 rounded-lg border bg-background text-foreground focus:ring-2 focus:ring-primary/20 outline-hidden shadow-2xs"
                        placeholder=""
                      />
                    </td>

                    {/* Quality */}
                    <td className="p-2 border-r min-w-[220px]">
                      <UniversalQualityInput
                        value={entry.qualityType}
                        title={entry.qualityType}
                        onChange={(newCode, option) => {
                          handleUpdateEntry(idx, "qualityType", newCode);
                          if (option?.size && !entry.size) {
                            handleUpdateEntry(idx, "size", option.size.replace("mm", ""));
                          }
                        }}
                        onFocus={() => setFocusedCell(entry.id || entry.rollNumber || String(idx), "qualityType")}
                        onBlur={clearFocusedCell}
                        options={availableQualities}
                        placeholder="— Select / Type Quality —"
                        compact={true}
                        inputClassName="h-8 text-xs font-semibold"
                      />
                    </td>

                    {/* Contractor */}
                    <td className="p-2 border-r min-w-[210px]">
                      <UniversalPersonnelInput
                        type="contractor"
                        value={entry.contractor || ""}
                        title={entry.contractor || "In-House / Direct"}
                        onChange={(name) => handleUpdateEntry(idx, "contractor", name)}
                        onFocus={() => setFocusedCell(entry.id || entry.rollNumber || String(idx), "contractor")}
                        onBlur={clearFocusedCell}
                        options={availableContractors.map((c) => ({
                          id: c.id,
                          name: c.name,
                          code: c.code,
                          type: "contractor",
                        }))}
                        placeholder="In-House / Direct"
                        compact={true}
                        inputClassName="h-8 text-xs font-semibold"
                        {...(!isReadOnly && contractorPerm.canCreate
                          ? {
                              onAddNew: () => {
                                setTargetEntryIndexForNewContractor(idx);
                                setQuickContractorModalOpen(true);
                              },
                              addNewLabel: "+ Register New Contractor...",
                            }
                          : {})}
                      />
                    </td>

                    {/* Initial Reading */}
                    <td className="p-2 border-r">
                      <input
                        type="number"
                        value={entry.initialReading !== undefined && entry.initialReading !== null ? entry.initialReading : ""}
                        onChange={(e) => handleUpdateEntry(idx, "initialReading", e.target.value)}
                        onFocus={() => setFocusedCell(entry.id || entry.rollNumber || String(idx), "initialReading")}
                        onBlur={clearFocusedCell}
                        className="w-full text-xs font-mono font-semibold text-right px-3 py-2 rounded-lg border bg-background text-foreground focus:ring-2 focus:ring-primary/20 outline-hidden shadow-2xs"
                        placeholder="0"
                      />
                    </td>

                    {/* Final Reading */}
                    <td className="p-2 border-r">
                      <input
                        type="number"
                        value={entry.finalReading !== undefined && entry.finalReading !== null ? entry.finalReading : ""}
                        onChange={(e) => handleUpdateEntry(idx, "finalReading", e.target.value)}
                        onFocus={() => setFocusedCell(entry.id || entry.rollNumber || String(idx), "finalReading")}
                        onBlur={clearFocusedCell}
                        className="w-full text-xs font-mono font-semibold text-right px-3 py-2 rounded-lg border bg-background text-foreground focus:ring-2 focus:ring-primary/20 outline-hidden shadow-2xs"
                        placeholder="0"
                      />
                    </td>

                    {/* Meter (Auto-Calculated) */}
                    <td className="p-2 border-r text-right bg-muted/20">
                      <div className="px-3 py-2 rounded-lg bg-muted/60 border border-border/40 font-mono font-extrabold text-xs text-foreground text-right shadow-2xs">
                        {entry.meter !== undefined && entry.meter !== null ? Number(entry.meter).toLocaleString() : "0"} m
                      </div>
                    </td>

                    {/* Gross Wt */}
                    <td className="p-2 border-r">
                      <input
                        type="number"
                        step="0.01"
                        value={entry.grossWeightKg !== undefined && entry.grossWeightKg !== null ? entry.grossWeightKg : ""}
                        onChange={(e) => handleUpdateEntry(idx, "grossWeightKg", e.target.value)}
                        onFocus={() => setFocusedCell(entry.id || entry.rollNumber || String(idx), "grossWeightKg")}
                        onBlur={clearFocusedCell}
                        className="w-full text-xs font-mono font-bold text-right px-3 py-2 rounded-lg border bg-background text-foreground focus:ring-2 focus:ring-primary/20 outline-hidden shadow-2xs"
                        placeholder="0.00"
                      />
                    </td>

                    {/* Tare Wt */}
                    <td className="p-2 border-r">
                      <input
                        type="number"
                        step="0.01"
                        value={entry.tareWeightKg !== undefined && entry.tareWeightKg !== null ? entry.tareWeightKg : ""}
                        onChange={(e) => handleUpdateEntry(idx, "tareWeightKg", e.target.value)}
                        onFocus={() => setFocusedCell(entry.id || entry.rollNumber || String(idx), "tareWeightKg")}
                        onBlur={clearFocusedCell}
                        className="w-full text-xs font-mono font-medium text-right px-3 py-2 rounded-lg border bg-background text-muted-foreground focus:ring-2 focus:ring-primary/20 outline-hidden shadow-2xs"
                        placeholder="1.20"
                      />
                    </td>

                    {/* Nett Wt (Auto-Calculated) */}
                    <td className="p-2 border-r text-right bg-emerald-500/5">
                      <div className="px-3 py-2 rounded-lg bg-emerald-500/10 border border-emerald-500/20 font-mono font-extrabold text-xs text-emerald-600 dark:text-emerald-400 text-right shadow-2xs">
                        {entry.nettWeightKg !== undefined && entry.nettWeightKg !== null ? Number(entry.nettWeightKg).toFixed(2) : "0.00"} kg
                      </div>
                    </td>

                    {/* Avg g/m (Auto-Calculated) */}
                    <td className="p-2 border-r text-right bg-purple-500/5">
                      <div className="px-3 py-2 rounded-lg bg-purple-500/10 border border-purple-500/20 font-mono font-extrabold text-xs text-purple-600 dark:text-purple-400 text-right shadow-2xs">
                        {entry.avgWeightPerMeter !== undefined && entry.avgWeightPerMeter !== null ? Number(entry.avgWeightPerMeter).toFixed(1) : "0.0"}
                      </div>
                    </td>

                    {/* Sup. Sign */}
                    <td className="p-2 border-r">
                      <input
                        type="text"
                        list="supervisors-datalist"
                        value={entry.supervisorSign || ""}
                        onChange={(e) => handleUpdateEntry(idx, "supervisorSign", e.target.value)}
                        onFocus={() => setFocusedCell(entry.id || entry.rollNumber || String(idx), "supervisorSign")}
                        onBlur={clearFocusedCell}
                        className="w-full text-xs text-center px-3 py-2 rounded-lg border bg-background text-foreground focus:ring-2 focus:ring-primary/20 outline-hidden shadow-2xs font-medium"
                        placeholder={supervisorName || "Sign"}
                      />
                      <datalist id="supervisors-datalist">
                        {availableSupervisors.map((s) => (
                          <option key={s.id} value={s.name} />
                        ))}
                      </datalist>
                    </td>

                    {/* Remarks */}
                    <td className="p-2 border-r">
                      <input
                        type="text"
                        value={entry.remarks || ""}
                        onChange={(e) => handleUpdateEntry(idx, "remarks", e.target.value)}
                        onFocus={() => setFocusedCell(entry.id || entry.rollNumber || String(idx), "remarks")}
                        onBlur={clearFocusedCell}
                        className="w-full text-xs px-3 py-2 rounded-lg border bg-background text-foreground focus:ring-2 focus:ring-primary/20 outline-hidden shadow-2xs"
                        placeholder="Notes / remarks..."
                      />
                    </td>

                    {/* Row Actions */}
                    <td className="p-2 text-center">
                      {!isReadOnly && (
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            onClick={() => handleDuplicateEntry(idx)}
                            className="p-2 rounded-lg text-slate-500 hover:text-sky-600 hover:bg-sky-50 dark:hover:bg-sky-950/40 border border-transparent hover:border-sky-200 transition-colors cursor-pointer"
                            title="Duplicate row for next roll cut"
                          >
                            <Copy className="w-4 h-4" />
                          </button>
                          {canDelete && (
                            <button
                              onClick={() => handleDeleteEntry(idx)}
                              className="p-2 rounded-lg text-slate-500 hover:text-destructive hover:bg-destructive/10 border border-transparent hover:border-destructive/20 transition-colors cursor-pointer"
                              title="Delete entry"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              }
            </tbody>
            <tfoot>
              <tr className="bg-muted font-bold border-t-2 text-foreground text-xs">
                <td className="p-3 text-center border-r font-extrabold">TOTAL</td>
                <td className="p-3 border-r font-mono font-bold">{populatedEntries.length} Rolls</td>
                <td className="p-3 border-r"></td>
                <td className="p-3 border-r text-center font-mono font-bold text-sky-600 dark:text-sky-400">{kpis.activeLoomsCount} Looms</td>
                <td className="p-3 border-r"></td>
                <td className="p-3 border-r"></td>
                <td className="p-3 border-r"></td>
                <td className="p-3 border-r"></td>
                <td className="p-3 border-r"></td>
                <td className="p-3 border-r text-right font-mono font-extrabold text-foreground">{kpis.totalMeters.toLocaleString()} m</td>
                <td className="p-3 border-r text-right font-mono font-bold">{kpis.totalGrossWtKg.toFixed(2)} kg</td>
                <td className="p-3 border-r text-right font-mono font-medium text-muted-foreground">{kpis.totalTareWtKg.toFixed(2)} kg</td>
                <td className="p-3 border-r text-right font-mono font-extrabold text-emerald-600 dark:text-emerald-400">{kpis.totalNettWtKg.toFixed(2)} kg</td>
                <td className="p-3 border-r text-right font-mono font-extrabold text-purple-600 dark:text-purple-400">{kpis.averageWeightPerMeter.toFixed(1)} g/m</td>
                <td className="p-3 border-r"></td>
                <td className="p-3 border-r"></td>
                <td className="p-3 text-center">
                  {!isReadOnly && (
                    <button
                      onClick={handleAddEntry}
                      className="inline-flex items-center justify-center p-2 rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 transition-colors cursor-pointer shadow-xs"
                      title="Add another row"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  )}
                </td>
              </tr>
            </tfoot>
          </table>
          </fieldset>
          <datalist id="roll-cutting-loom-options">
            {Array.from({ length: totalFactoryLooms }, (_, i) => i + 1).map((num) => (
              <option key={num} value={num}>
                Loom #{num} {loomAllocations[num]?.qualityCode ? `• ${loomAllocations[num].qualityCode}` : ""}
              </option>
            ))}
          </datalist>
        </div>
      </div>
      </div>

      {/* MOBILE APP VIEW */}
      <div className="block md:hidden space-y-3">
        {/* Mobile Header Card */}
        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-2xs space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="p-2 rounded-xl bg-sky-50 text-sky-600 border border-sky-200/60 shrink-0">
                <Scissors className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <h1 className="text-base font-extrabold text-slate-900 tracking-tight leading-snug">
                    Roll Cutting Report
                  </h1>
                  <span
                    className={`text-[9px] font-bold uppercase px-1.5 py-0.5 rounded-full border ${
                      reportStatus === "SUBMITTED" || reportStatus === "APPROVED"
                        ? "bg-emerald-50 text-emerald-700 border-emerald-300"
                        : "bg-slate-100 text-slate-700 border-slate-300"
                    }`}
                  >
                    {reportStatus === "SUBMITTED" ? "✓ Submitted" : reportStatus === "APPROVED" ? "★ Approved" : "Draft"}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 font-medium truncate">
                  Circular Loom Fabric Doffing
                </p>
              </div>
            </div>

            {/* Primary Add Roll Button */}
            {!isReadOnly && (
              <button
                data-testid="mobile-add-roll"
                onClick={handleAddEntry}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold text-white bg-primary hover:bg-primary/90 rounded-xl transition-all shadow-xs shrink-0 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Roll</span>
              </button>
            )}
          </div>

          {/* Auto-save & Secondary Action Toolbar */}
          <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
            <div className="min-w-[144px] h-7 flex items-center tabular-nums">
              {autoSaving ? (
                <div className="flex items-center gap-1.5 text-xs text-amber-700 font-semibold whitespace-nowrap">
                  <div className="h-2 w-2 rounded-full bg-amber-500 animate-ping shrink-0" />
                  <span>Auto-saving...</span>
                </div>
              ) : autoSave.autoSaveError ? (
                <button
                  type="button"
                  onClick={() => {
                    void autoSave.flush();
                  }}
                  className="px-2 py-0.5 bg-rose-50 text-rose-700 border border-rose-200 rounded-md text-[11px] font-semibold cursor-pointer"
                >
                  Retry Auto-save
                </button>
              ) : lastAutoSavedAt ? (
                <div className="flex items-center gap-1.5 text-xs text-emerald-700 font-semibold whitespace-nowrap">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                  <span className="font-mono text-[11px] tabular-nums">
                    Saved {lastAutoSavedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                  </span>
                </div>
              ) : (
                <span className="text-xs text-slate-400 font-semibold whitespace-nowrap">Auto-save ready</span>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                onClick={() => setPrintModalOpen(true)}
                disabled={populatedEntries.length === 0}
                className="!min-h-0 h-8 w-8 text-slate-600 hover:text-slate-900 border border-slate-200 rounded-xl hover:bg-slate-50 shadow-2xs flex items-center justify-center cursor-pointer disabled:opacity-50 transition-colors"
                title="Print Official Report"
              >
                <Printer className="h-3.5 w-3.5" />
              </button>

              <button
                onClick={() => exportLoomRollCuttingExcel({ report: reportDataForPrint, entries: populatedEntries, kpis })}
                disabled={populatedEntries.length === 0}
                className="!min-h-0 h-8 w-8 text-emerald-700 hover:text-emerald-800 border border-slate-200 rounded-xl hover:bg-slate-50 shadow-2xs flex items-center justify-center cursor-pointer disabled:opacity-50 transition-colors"
                title="Export Excel"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
              </button>

              {!isReadOnly && (
                <button
                  onClick={handleSubmitReport}
                  disabled={submitting || loading || populatedEntries.length === 0}
                  className="!min-h-0 h-8 px-3 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl shadow-2xs transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <span>{submitting ? "..." : "Submit"}</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Mobile Date, Shift & Supervisor Card */}
        <div className="bg-white border border-slate-200/80 rounded-2xl p-3 shadow-2xs space-y-2.5">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <div className="h-5 flex items-center justify-between mb-1">
                <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                  <Calendar className="h-2.5 w-2.5 text-slate-400" />
                  <span>Date:</span>
                </label>
                <button
                  type="button"
                  onClick={() => setSelectedDate(new Date().toISOString().slice(0, 10))}
                  className="!min-h-0 text-[10px] font-bold text-primary hover:underline cursor-pointer"
                >
                  Today
                </button>
              </div>
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="w-full !min-h-0 h-9 px-2.5 text-xs font-semibold bg-slate-50 border border-slate-200 rounded-xl outline-none focus:bg-white focus:border-slate-800 transition-colors"
              />
            </div>

            <div>
              <div className="h-5 flex items-center justify-between mb-1">
                <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                  <Clock className="h-2.5 w-2.5 text-slate-400" />
                  <span>Shift:</span>
                </label>
              </div>
              <select
                value={selectedShift}
                onChange={(e) => setSelectedShift(e.target.value)}
                className="w-full !min-h-0 h-9 px-2.5 text-xs font-semibold bg-slate-50 border border-slate-200 rounded-xl outline-none focus:bg-white focus:border-slate-800 transition-colors truncate cursor-pointer"
              >
                {availableShifts.map((s) => (
                  <option key={s.id} value={s.name}>
                    {s.name}
                  </option>
                ))}
                {!availableShifts.some((s) => s.name === selectedShift) && (
                  <option value={selectedShift}>{selectedShift}</option>
                )}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1 flex items-center gap-1">
              <User className="h-2.5 w-2.5 text-slate-400" />
              <span>Shift Supervisor:</span>
            </label>
            <UniversalPersonnelInput
              disabled={isReadOnly}
              value={supervisorName}
              onChange={(val) => {
                lastUserEditTimeRef.current = Date.now();
                hasUnsavedLocalEditsRef.current = true;
                markLocalEditRef.current?.();
                setSupervisorName(val);
              }}
              options={availableSupervisors}
              placeholder="Select or enter supervisor..."
              inputClassName="!min-h-0 !h-9 rounded-xl bg-slate-50 border-slate-200 text-xs font-semibold focus:bg-white"
            />
          </div>
        </div>

        {/* Mobile 2x2 KPI Grid */}
        <div className="grid grid-cols-2 gap-2">
          <div className="bg-white border border-slate-200/80 rounded-xl p-2.5 shadow-2xs">
            <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Total Cut Rolls</div>
            <div className="mt-0.5 flex items-baseline gap-1">
              <span className="text-xl font-black font-mono text-slate-900">{kpis.totalRollsCount}</span>
              <span className="text-[10px] font-medium text-slate-500">rolls</span>
            </div>
          </div>

          <div className="bg-white border border-slate-200/80 rounded-xl p-2.5 shadow-2xs">
            <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Total Cut Length</div>
            <div className="mt-0.5 flex items-baseline gap-1">
              <span className="text-xl font-black font-mono text-sky-700">{kpis.totalMeters.toLocaleString()}</span>
              <span className="text-[10px] font-medium text-slate-500">m</span>
            </div>
          </div>

          <div className="bg-white border border-slate-200/80 rounded-xl p-2.5 shadow-2xs">
            <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Nett Fabric Wt</div>
            <div className="mt-0.5 flex items-baseline gap-1">
              <span className="text-xl font-black font-mono text-emerald-700">{kpis.totalNettWtKg.toFixed(1)}</span>
              <span className="text-[10px] font-medium text-slate-500">kg</span>
            </div>
          </div>

          <div className="bg-white border border-slate-200/80 rounded-xl p-2.5 shadow-2xs">
            <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Avg Weight / Meter</div>
            <div className="mt-0.5 flex items-baseline gap-1">
              <span className="text-xl font-black font-mono text-purple-700">{kpis.averageWeightPerMeter.toFixed(1)}</span>
              <span className="text-[10px] font-medium text-slate-500">g/m</span>
            </div>
          </div>
        </div>

        {/* Mobile Search & Count Bar */}
        <div className="space-y-2">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              placeholder="Filter roll #, loom #, quality, contractor..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-8 pr-7 py-2 text-xs bg-white border border-slate-200 rounded-xl outline-none focus:border-slate-800 shadow-2xs"
            />
            {search && (
              <button
                onClick={() => setSearch("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center justify-between text-xs text-slate-500 px-1 pt-0.5">
            <span className="font-bold text-slate-800">
              {populatedEntries.length} Roll(s) Logged
            </span>
            <div className="flex items-center gap-2 font-medium">
              <button
                onClick={expandAllRolls}
                className="text-sky-600 hover:text-sky-800 cursor-pointer font-semibold"
              >
                Expand All
              </button>
              <span className="text-slate-300">•</span>
              <button
                onClick={collapseAllRolls}
                className="text-slate-600 hover:text-slate-800 cursor-pointer font-semibold"
              >
                Collapse All
              </button>
            </div>
          </div>
        </div>

        {/* Mobile Roll Cards Feed */}
        <div className="space-y-2.5">
          {loading ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-xs text-slate-500 flex flex-col items-center justify-center gap-2 shadow-2xs">
              <div className="h-5 w-5 border-2 border-slate-300 border-t-slate-800 rounded-full animate-spin" />
              <span>Loading Roll Cutting Log...</span>
            </div>
          ) : populatedEntries.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 text-center space-y-2 shadow-2xs">
              <div className="h-10 w-10 rounded-full bg-slate-100 flex items-center justify-center text-slate-400 mx-auto">
                <Scissors className="h-5 w-5" />
              </div>
              <p className="text-xs font-bold text-slate-700">No Cut Rolls Recorded</p>
              <p className="text-[11px] text-slate-400">
                Tap &ldquo;+ Add Roll&rdquo; above to record a new finished fabric roll cut from circular looms.
              </p>
            </div>
          ) : (
            entries
              .map((entry, idx) => ({ entry, idx }))
              .filter(({ entry }) => isRollCuttingRowPopulated(entry))
              .map(({ entry, idx }) => {
              const cardKey = entry.id || entry.rollNumber || String(idx);
              const isExpanded = expandedRolls.has(cardKey);

              return (
                <div
                  key={cardKey}
                  id={`roll-card-${cardKey}`}
                  className="bg-white border border-slate-200/80 rounded-2xl shadow-2xs overflow-hidden transition-all"
                >
                  {/* Collapsed Header */}
                  <div
                    onClick={() => toggleExpandRoll(cardKey)}
                    className="p-3 cursor-pointer space-y-2 transition-colors hover:bg-slate-50/80"
                  >
                    {/* Line 1: Roll # & Loom # badges, Cut Length & Weight, Chevron */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="px-2 py-0.5 text-xs font-mono font-bold rounded-lg bg-slate-900 text-white border border-slate-900 shadow-2xs">
                          {entry.rollNumber || `#${entry.sequence}`}
                        </span>

                        <span className="px-1.5 py-0.5 text-xs font-mono font-bold rounded-md bg-sky-50 text-sky-700 border border-sky-200">
                          Loom #{entry.loomNumber || "-"}
                        </span>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <div className="flex items-center gap-1.5 text-xs font-mono">
                          <span className="font-black text-sky-700">
                            {entry.meter > 0 ? `${entry.meter} m` : "0 m"}
                          </span>
                          <span className="text-slate-300">•</span>
                          <span className="font-bold text-emerald-600">
                            {Number(entry.nettWeightKg) > 0 ? `${Number(entry.nettWeightKg).toFixed(1)} kg` : "0.0 kg"}
                          </span>
                        </div>
                        {isExpanded ? (
                          <ChevronUp className="h-4 w-4 text-slate-400 shrink-0" />
                        ) : (
                          <ChevronDown className="h-4 w-4 text-slate-400 shrink-0" />
                        )}
                      </div>
                    </div>

                    {/* Line 2: Quality spec full-width & Contractor / Size on right */}
                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100/80 text-xs">
                      <div className="font-bold text-slate-800 truncate" title={entry.qualityType || "No Quality"}>
                        {entry.qualityType || "No Quality"}
                      </div>
                      <div className="text-[11px] text-slate-500 font-medium shrink-0 truncate">
                        {entry.contractor || "No Contractor"}{entry.size ? ` • ${entry.size}mm` : ""}
                      </div>
                    </div>
                  </div>

                  {/* Expanded Body */}
                  {isExpanded && (
                    <fieldset disabled={isReadOnly} className="border-0 p-0 m-0 min-w-0 block">
                    <div className="p-3 pt-0 border-t border-slate-100 space-y-3 bg-slate-50/30">
                      {/* Row 1: Roll # (col-span-3), Loom # & Size */}
                      <div className="pt-2 grid grid-cols-5 gap-2">
                        <div className="col-span-3">
                          <label className="block text-[10px] font-bold text-slate-500 mb-1">Roll #:</label>
                          <input
                            type="text"
                            value={entry.rollNumber}
                            onChange={(e) => handleUpdateEntry(idx, "rollNumber", e.target.value)}
                            onFocus={() => setFocusedCell(entry.id || entry.rollNumber || String(idx), "rollNumber")}
                            onBlur={clearFocusedCell}
                            className="w-full !min-h-0 h-9 text-xs font-mono font-bold px-2.5 rounded-xl border border-slate-200 bg-white text-foreground focus:border-slate-800 outline-none"
                          />
                        </div>

                        <div className="col-span-1">
                          <label className="block text-[10px] font-bold text-slate-500 mb-1 truncate" title={`Loom # (1-${totalFactoryLooms})`}>Loom #:</label>
                          <input
                            type="number"
                            min="1"
                            max={totalFactoryLooms}
                            value={entry.loomNumber || ""}
                            onChange={(e) => handleUpdateEntry(idx, "loomNumber", Number(e.target.value))}
                            onFocus={() => setFocusedCell(entry.id || entry.rollNumber || String(idx), "loomNumber")}
                            onBlur={clearFocusedCell}
                            className="w-full !min-h-0 h-9 text-xs font-mono font-bold text-center px-1 rounded-xl border bg-sky-50 text-sky-800 border-sky-300 outline-none"
                            placeholder={`1-${totalFactoryLooms}`}
                          />
                        </div>

                        <div className="col-span-1">
                          <label className="block text-[10px] font-bold text-slate-500 mb-1 truncate" title="Size (mm)">Size:</label>
                          <input
                            type="text"
                            value={entry.size}
                            onChange={(e) => handleUpdateEntry(idx, "size", e.target.value)}
                            onFocus={() => setFocusedCell(entry.id || entry.rollNumber || String(idx), "size")}
                            onBlur={clearFocusedCell}
                            className="w-full !min-h-0 h-9 text-xs font-mono text-center px-1 rounded-xl border border-slate-200 bg-white outline-none"
                            placeholder="mm"
                          />
                        </div>
                      </div>

                      {/* Quality Selector */}
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 mb-1">Quality / Specification:</label>
                        <UniversalQualityInput
                          value={entry.qualityType}
                          onChange={(newCode, matchedOpt) => {
                            handleUpdateEntry(idx, "qualityType", newCode);
                            if (matchedOpt?.size) {
                              handleUpdateEntry(idx, "size", matchedOpt.size);
                            } else if (matchedOpt?.reedSpaceCm) {
                              handleUpdateEntry(idx, "size", String(matchedOpt.reedSpaceCm * 10));
                            }
                          }}
                          onFocus={() => setFocusedCell(entry.id || entry.rollNumber || String(idx), "qualityType")}
                          onBlur={clearFocusedCell}
                          options={availableQualities}
                          placeholder="Select quality..."
                          compact={false}
                          inputClassName="!min-h-0 !h-9 text-xs font-bold bg-white rounded-xl border-slate-200"
                        />
                      </div>

                      {/* Operator & Contractor Row */}
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <div className="h-5 flex items-center justify-between mb-1">
                            <label className="text-[10px] font-bold text-slate-500">Operator:</label>
                          </div>
                          <select
                            value={entry.supervisorSign || ""}
                            onChange={(e) => handleUpdateEntry(idx, "supervisorSign", e.target.value)}
                            onFocus={() => setFocusedCell(entry.id || entry.rollNumber || String(idx), "supervisorSign")}
                            onBlur={clearFocusedCell}
                            className="w-full !min-h-0 h-9 text-xs px-2.5 rounded-xl border border-slate-200 bg-white outline-none font-medium truncate cursor-pointer focus:border-slate-800"
                          >
                            <option value="">-- Select Operator --</option>
                            {availableOperators.map((o) => (
                              <option key={o.id || o.name} value={o.name}>
                                {o.name}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <div className="h-5 flex items-center justify-between mb-1">
                            <label className="text-[10px] font-bold text-slate-500">Contractor:</label>
                            {!isReadOnly && contractorPerm.canCreate && (
                              <button
                                type="button"
                                onClick={() => {
                                  setTargetEntryIndexForNewContractor(idx);
                                  setQuickContractorModalOpen(true);
                                }}
                                className="!min-h-0 text-[10px] font-bold text-primary hover:underline cursor-pointer"
                              >
                                + New
                              </button>
                            )}
                          </div>
                          <select
                            value={entry.contractor || ""}
                            onChange={(e) => handleUpdateEntry(idx, "contractor", e.target.value)}
                            onFocus={() => setFocusedCell(entry.id || entry.rollNumber || String(idx), "contractor")}
                            onBlur={clearFocusedCell}
                            className="w-full !min-h-0 h-9 text-xs px-2.5 rounded-xl border border-slate-200 bg-white outline-none font-medium truncate cursor-pointer focus:border-slate-800"
                          >
                            <option value="">-- Contractor --</option>
                            {availableContractors.map((c) => (
                              <option key={c.id || c.name} value={c.name}>
                                {c.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      {/* Meter Readings Block (3-col) */}
                      <div className="p-3 bg-sky-50/70 border border-sky-200/70 rounded-2xl space-y-2">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-sky-900">
                          Meter Counter Readings
                        </div>
                        <div className="grid grid-cols-3 gap-2">
                          <div>
                            <label className="block text-[9px] font-bold text-slate-500 mb-1">Prev Reading:</label>
                            <input
                              type="number"
                              value={entry.initialReading ?? ""}
                              onChange={(e) => handleUpdateEntry(idx, "initialReading", e.target.value)}
                              onFocus={() => setFocusedCell(entry.id || entry.rollNumber || String(idx), "initialReading")}
                              onBlur={clearFocusedCell}
                              className="w-full !min-h-0 h-9 text-xs font-mono font-bold text-right px-2.5 bg-white rounded-xl border border-sky-200 outline-none focus:border-sky-500"
                              placeholder="0"
                            />
                          </div>

                          <div>
                            <label className="block text-[9px] font-bold text-slate-500 mb-1">Curr Reading:</label>
                            <input
                              type="number"
                              value={entry.finalReading ?? ""}
                              onChange={(e) => handleUpdateEntry(idx, "finalReading", e.target.value)}
                              onFocus={() => setFocusedCell(entry.id || entry.rollNumber || String(idx), "finalReading")}
                              onBlur={clearFocusedCell}
                              className="w-full !min-h-0 h-9 text-xs font-mono font-bold text-right px-2.5 bg-white rounded-xl border border-sky-200 outline-none focus:border-sky-500"
                              placeholder="0"
                            />
                          </div>

                          <div>
                            <label className="block text-[9px] font-bold text-slate-500 mb-1">Cut Length:</label>
                            <div className="w-full !min-h-0 h-9 text-xs font-mono font-black text-right px-2.5 bg-sky-100 text-sky-900 rounded-xl border border-sky-300 flex items-center justify-end">
                              {entry.meter > 0 ? `${entry.meter} m` : "0 m"}
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Weight Measurements Block (4-col) */}
                      <div className="p-3 bg-emerald-50/70 border border-emerald-200/70 rounded-2xl space-y-2">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-900">
                          Scale Weight Measurements
                        </div>
                        <div className="grid grid-cols-4 gap-1.5">
                          <div>
                            <label className="block text-[9px] font-bold text-slate-500 mb-1">Gross (kg):</label>
                            <input
                              type="number"
                              step="0.01"
                              value={entry.grossWeightKg ?? ""}
                              onChange={(e) => handleUpdateEntry(idx, "grossWeightKg", e.target.value)}
                              onFocus={() => setFocusedCell(entry.id || entry.rollNumber || String(idx), "grossWeightKg")}
                              onBlur={clearFocusedCell}
                              className="w-full !min-h-0 h-9 text-xs font-mono font-bold text-right px-2 bg-white rounded-xl border border-emerald-200 outline-none focus:border-emerald-500"
                              placeholder="0"
                            />
                          </div>

                          <div>
                            <label className="block text-[9px] font-bold text-slate-500 mb-1">Tare (kg):</label>
                            <input
                              type="number"
                              step="0.01"
                              value={entry.tareWeightKg ?? ""}
                              onChange={(e) => handleUpdateEntry(idx, "tareWeightKg", e.target.value)}
                              onFocus={() => setFocusedCell(entry.id || entry.rollNumber || String(idx), "tareWeightKg")}
                              onBlur={clearFocusedCell}
                              className="w-full !min-h-0 h-9 text-xs font-mono font-bold text-right px-2 bg-white rounded-xl border border-emerald-200 outline-none focus:border-emerald-500"
                              placeholder="1.2"
                            />
                          </div>

                          <div>
                            <label className="block text-[9px] font-bold text-slate-500 mb-1">Nett (kg):</label>
                            <div className="w-full !min-h-0 h-9 text-xs font-mono font-black text-right px-2 bg-emerald-100 text-emerald-900 rounded-xl border border-emerald-300 flex items-center justify-end truncate">
                              {Number(entry.nettWeightKg) > 0 ? Number(entry.nettWeightKg).toFixed(1) : "0"}
                            </div>
                          </div>

                          <div>
                            <label className="block text-[9px] font-bold text-slate-500 mb-1">Avg (g/m):</label>
                            <div className="w-full !min-h-0 h-9 text-xs font-mono font-black text-right px-2 bg-purple-100 text-purple-900 rounded-xl border border-purple-300 flex items-center justify-end truncate">
                              {Number(entry.avgWeightPerMeter) > 0 ? Number(entry.avgWeightPerMeter).toFixed(0) : "0"}
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Photo & Remarks Row */}
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setPhotoModalIndex(idx)}
                          className={`!min-h-0 h-9 px-3 text-xs font-semibold rounded-xl border transition-all inline-flex items-center gap-1.5 shrink-0 cursor-pointer ${
                            entry.photoUrl
                              ? "bg-emerald-50 text-emerald-700 border-emerald-300"
                              : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50 shadow-2xs"
                          }`}
                        >
                          {entry.photoUrl ? (
                            <>
                              <ImageIcon className="h-3.5 w-3.5 text-emerald-600" />
                              <span>Photo (1)</span>
                            </>
                          ) : (
                            <>
                              <Camera className="h-3.5 w-3.5 text-slate-400" />
                              <span>+ Photo</span>
                            </>
                          )}
                        </button>

                        <input
                          type="text"
                          value={entry.remarks || ""}
                          onChange={(e) => handleUpdateEntry(idx, "remarks", e.target.value)}
                          onFocus={() => setFocusedCell(entry.id || entry.rollNumber || String(idx), "remarks")}
                          onBlur={clearFocusedCell}
                          placeholder="Notes / inspection remarks..."
                          className="flex-1 min-w-0 !min-h-0 h-9 px-3 text-xs bg-white border border-slate-200 rounded-xl outline-none focus:border-slate-800 transition-colors"
                        />
                      </div>

                      {/* Actions: Duplicate & Delete */}
                      {!isReadOnly && (
                        <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                          <button
                            type="button"
                            onClick={() => handleDuplicateEntry(idx)}
                            className="!min-h-0 h-8 px-3 text-xs font-semibold text-sky-700 bg-sky-50 hover:bg-sky-100 border border-sky-200 rounded-xl transition-all inline-flex items-center gap-1.5 cursor-pointer shadow-2xs"
                          >
                            <Copy className="h-3.5 w-3.5" />
                            <span>Duplicate for Next Roll</span>
                          </button>

                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => handleDeleteEntry(idx)}
                              className="!min-h-0 h-8 w-8 text-rose-500 hover:text-rose-700 hover:bg-rose-50 border border-transparent hover:border-rose-200 rounded-xl transition-all flex items-center justify-center cursor-pointer"
                              title="Delete roll"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    </fieldset>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Mobile Bottom Action Buttons */}
        {!isReadOnly && (
          <div className="pt-2 space-y-2">
            <button
              type="button"
              onClick={handleAddEntry}
              className="w-full py-2.5 px-3 rounded-xl border border-dashed border-sky-300 bg-sky-50/70 hover:bg-sky-100/70 text-sky-800 text-xs font-bold transition-all flex items-center justify-center gap-1.5 shadow-2xs cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>Add Another Roll Entry</span>
            </button>

            <button
              type="button"
              onClick={handleSubmitReport}
              disabled={submitting || loading || populatedEntries.length === 0}
              className="w-full py-2.5 text-xs font-bold rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs transition-all flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              <CheckCircle2 className="h-4 w-4" />
              <span>{submitting ? "Submitting..." : "Submit Final Roll Cutting Report"}</span>
            </button>
          </div>
        )}
      </div>

      {/* Quick Register Contractor Modal */}
      {quickContractorModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs">
          <div className="bg-card text-card-foreground rounded-xl border shadow-xl w-full max-w-sm overflow-hidden animate-in fade-in duration-150">
            <div className="flex items-center justify-between px-4 py-3 border-b bg-muted/40">
              <div className="flex items-center gap-2">
                <Building className="w-4 h-4 text-primary" />
                <h3 className="font-bold text-xs text-foreground">Register Contractor</h3>
              </div>
              <button
                onClick={() => setQuickContractorModalOpen(false)}
                className="p-1 rounded hover:bg-muted text-muted-foreground cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateQuickContractor} className="p-4 space-y-3">
              <div>
                <label className="text-xs font-semibold text-foreground block mb-1">
                  Contractor Name <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Sharma Enterprise"
                  value={quickContractorName}
                  onChange={(e) => setQuickContractorName(e.target.value)}
                  className="w-full text-xs px-2.5 py-1.5 rounded-lg border bg-background text-foreground focus:ring-2 focus:ring-primary/20 outline-hidden"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-foreground block mb-1">
                  Code (Optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g. CON-005"
                  value={quickContractorCode}
                  onChange={(e) => setQuickContractorCode(e.target.value)}
                  className="w-full text-xs font-mono uppercase px-2.5 py-1.5 rounded-lg border bg-background text-foreground focus:ring-2 focus:ring-primary/20 outline-hidden"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-foreground block mb-1">
                  Phone (Optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g. 9876543210"
                  value={quickContractorPhone}
                  onChange={(e) => setQuickContractorPhone(e.target.value)}
                  className="w-full text-xs font-mono px-2.5 py-1.5 rounded-lg border bg-background text-foreground focus:ring-2 focus:ring-primary/20 outline-hidden"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t">
                <button
                  type="button"
                  onClick={() => setQuickContractorModalOpen(false)}
                  className="px-2.5 py-1.5 text-xs font-semibold rounded-lg border bg-card hover:bg-muted text-foreground transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={quickContractorSaving}
                  className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground transition-colors cursor-pointer disabled:opacity-50"
                >
                  {quickContractorSaving ? "Saving..." : "Save & Assign"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Evidence Photo Modal Governed by RBAC (Camera vs Upload) */}
      {photoModalIndex !== null && entries[photoModalIndex] && (
        <PhotoEvidenceModal
          isOpen={photoModalIndex !== null}
          onClose={() => setPhotoModalIndex(null)}
          title={`Roll Evidence Photo — ${entries[photoModalIndex].rollNumber} (Loom #${entries[photoModalIndex].loomNumber})`}
          timeSlot={`${selectedShift} - Loom #${entries[photoModalIndex].loomNumber}`}
          currentPhotoUrl={entries[photoModalIndex].photoUrl || undefined}
          allowUpload={canUploadPhoto}
          allowCapture={canCapturePhoto}
          disabled={isReadOnly}
          onSavePhoto={(url) => {
            handleUpdateEntry(photoModalIndex, "photoUrl", url);
            setPhotoModalIndex(null);
          }}
          onRemovePhoto={() => {
            handleUpdateEntry(photoModalIndex, "photoUrl", null);
            setPhotoModalIndex(null);
          }}
        />
      )}

      {/* Print Preview Modal */}
      <LoomRollCuttingPrintModal
        open={printModalOpen}
        onClose={() => setPrintModalOpen(false)}
        report={reportDataForPrint}
        entries={populatedEntries}
        kpis={kpis}
      />
    </div>
  );
}
