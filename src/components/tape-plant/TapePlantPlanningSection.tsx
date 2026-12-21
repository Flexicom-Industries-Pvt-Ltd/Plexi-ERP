"use client";

import React, { useEffect, useState, useRef, useCallback } from "react";
import { toast } from "sonner";
import {
  CheckCircle,
  Loader2,
  Sparkles,
  Plus,
  Trash2,
  Copy,
  Layers,
  FlaskConical,
  Eye,
  FileSpreadsheet,
  SunMedium,
  Maximize2,
  Minimize2,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import dynamic from "next/dynamic";
import { generateTapePlantPlanningExcel } from "@/lib/tape-plant/planning-export";
import { parseRecipeQuality } from "@/lib/tape-plant/recipe-format";
import { useModulePermissions } from "@/components/providers/PermissionsProvider";
import {
  formatRpModeLabel,
  inferRpModeFromComposition,
  normalizeRpMode,
  normalizeTapeMaterialName,
  RecipeRpMode,
  TAPE_MATERIAL_LDPE_040,
  TAPE_MATERIAL_MIXED_RP,
  TAPE_MATERIAL_NATURAL_RP,
  TAPE_MATERIAL_RP_WHITE,
  TAPE_MATERIAL_RP_YELLOW,
} from "@/lib/tape-plant/material-names";
import {
  buildMaterialsForRecipeMode,
  calculateActualAshContent,
  rescaleMaterialsForPlannedQty,
  resolveRecipeProfileForMode,
  round2,
  updateMaterialRowBidirectional,
} from "@/lib/tape-plant/recipe-formulation";
import { QualityCombobox } from "./QualityCombobox";
import { useProductionShifts } from "@/hooks/useProductionShifts";
import { useProductionRealtime } from "@/hooks/useProductionRealtime";
import { RealtimeSyncBadge } from "@/components/production/RealtimeSyncBadge";
import { AutoSaveStatusPill } from "@/components/production/AutoSaveStatusPill";
import { useDebouncedAutoSave } from "@/hooks/useDebouncedAutoSave";

const PlanningPrintPreviewModal = dynamic(
  () => import("./PlanningPrintPreviewModal").then((m) => m.PlanningPrintPreviewModal),
  { ssr: false }
);

export interface MaterialRow {
  material: string;
  quantity: number | string;
  percentage: number | string;
}

export const DEFAULT_MATERIALS: MaterialRow[] = [
  { material: "PP", quantity: "", percentage: "" },
  { material: "CC", quantity: "", percentage: "" },
  { material: TAPE_MATERIAL_LDPE_040, quantity: "", percentage: "" },
  { material: "MB", quantity: "", percentage: "" },
  { material: TAPE_MATERIAL_RP_WHITE, quantity: "", percentage: "" },
  { material: TAPE_MATERIAL_RP_YELLOW, quantity: "", percentage: "" },
  { material: TAPE_MATERIAL_MIXED_RP, quantity: "", percentage: "" },
  { material: TAPE_MATERIAL_NATURAL_RP, quantity: "", percentage: "" },
];

export interface RecipePlanItem {
  id: string;
  clientUid?: string;
  recipeQuality: string;
  tapeType: "PP" | "LPP" | string;
  rpMode?: RecipeRpMode;
  denier: number | string;
  tapeWidth: number | string;
  strength: number | string;
  eloPercent: number | string;
  bobbinMarking: string;
  colour: string;
  spacerSize: string;
  requiredAsh: number | string;
  ashPercent: number | string;
  plannedQtyKg: number | string;
  omega: string;
  vistPercent: number | string;
  remarks: string;
  materials: MaterialRow[];
  isDayNight?: boolean;
  carriedOverFromShift?: string;
  shiftId?: string;
  shiftName?: string;
}

function generateTempId(prefix = "temp"): string {
  const rand = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID().slice(0, 8) : Date.now().toString(36);
  return `${prefix}-${Date.now()}-${rand}`;
}

export const createEmptyRecipePlan = (
  _index: number = 1,
  defaultShiftId?: string,
  defaultShiftName?: string
): RecipePlanItem => {
  const tempId = generateTempId("temp");
  return {
    id: tempId,
    clientUid: tempId,
    recipeQuality: "",
    tapeType: "PP",
    rpMode: "WITH_RP",
    denier: "",
    tapeWidth: "",
    strength: "",
    eloPercent: "",
    bobbinMarking: "",
    colour: "",
    spacerSize: "",
    requiredAsh: "",
    ashPercent: "",
    plannedQtyKg: "",
    omega: "",
    vistPercent: "",
    remarks: "",
    materials: DEFAULT_MATERIALS.map((m) => ({ material: m.material, quantity: "", percentage: "" })),
    isDayNight: false,
    shiftId: defaultShiftId,
    shiftName: defaultShiftName,
  };
};

interface TapePlantPlanningSectionProps {
  date: string;
  shiftId: string;
  shiftName: string;
  shifts?: { id: string; name: string; startTime?: string; endTime?: string }[];
}

export function TapePlantPlanningSection({ date, shiftId, shiftName, shifts }: TapePlantPlanningSectionProps) {
  const { canWrite, canDelete } = useModulePermissions(["TAPE_PLANT", "PRODUCTION"]);
  const [status, setStatus] = useState("SAVED");
  const isReadOnly = !canWrite || status === "APPROVED";
  const isReadOnlyRef = useRef(isReadOnly);
  isReadOnlyRef.current = isReadOnly;
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const isInitialLoadedRef = useRef(false);
  const lastSavedPayloadRef = useRef("");
  const lastUserEditTimeRef = useRef<number>(0);
  const [showPrintModal, setShowPrintModal] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Close fullscreen on Escape
  useEffect(() => {
    if (!isFullscreen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsFullscreen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isFullscreen]);

  // Sourced strictly from Shift Master via useProductionShifts
  const { shifts: masterShifts, allowDayNight } = useProductionShifts();
  const availableShifts = shifts && shifts.length > 0 ? shifts : masterShifts;

  // Multi-recipe state
  const [recipePlans, setRecipePlans] = useState<RecipePlanItem[]>([createEmptyRecipePlan(1)]);
  const [activeRecipeIndex, setActiveRecipeIndex] = useState<number>(0);
  const [masterRecipes, setMasterRecipes] = useState<any[]>([]);
  const latestStateRef = useRef({
    date,
    shiftId,
    status,
    recipePlans,
  });
  latestStateRef.current = { date, shiftId, status, recipePlans };

  const handleExportExcel = () => {
    try {
      generateTapePlantPlanningExcel({
        date,
        shiftName,
        status,
        plans: recipePlans,
        shifts: availableShifts,
      });
      toast.success("Excel plan downloaded successfully");
    } catch (err) {
      console.error("Export error:", err);
      toast.error("Failed to export Excel file");
    }
  };

  // Load Data Centre master recipes
  useEffect(() => {
    fetch("/api/data-centre/tape-plant-recipes?activeOnly=true")
      .then((r) => (r.ok ? r.json() : []))
      .then((data) => {
        if (Array.isArray(data)) setMasterRecipes(data);
      })
      .catch((err) => console.error("Error loading master recipes:", err));
  }, []);

  // Authoritative data fetch
  const loadAuthoritativePlan = useCallback(async () => {
    if (!date || !shiftId) return;
    try {
      const r = await fetch(
        `/api/production/tape-plant/planning?date=${date}&shiftId=${shiftId}&_t=${Date.now()}`,
        {
          cache: "no-store",
          headers: {
            Pragma: "no-cache",
            "Cache-Control": "no-cache",
          },
        }
      );
      if (!r.ok) return;
      const data = await r.json();
      if (!data) return;

      if (Array.isArray(data.plans) && data.plans.length > 0) {
        const loaded = data.plans.map((p: any) => ({
          id: p.id,
          clientUid: p.clientUid || p.id || generateTempId("client"),
          recipeQuality: p.recipeQuality || "",
          tapeType: p.tapeType || "PP",
          rpMode: normalizeRpMode(p.rpMode),
          denier: p.denier ?? "",
          tapeWidth: p.tapeWidth ?? "",
          strength: p.strength ?? "",
          eloPercent: p.eloPercent ?? "",
          bobbinMarking: p.bobbinMarking || "",
          colour: p.colour || "",
          spacerSize: p.spacerSize || "",
          requiredAsh: p.requiredAsh ?? "",
          ashPercent: p.ashPercent ?? "",
          plannedQtyKg: p.plannedQtyKg ? p.plannedQtyKg : "",
          omega: p.omega || "",
          vistPercent: p.vistPercent ?? "",
          remarks: p.remarks || "",
          materials:
            Array.isArray(p.materials) && p.materials.length > 0
              ? p.materials.map((m: MaterialRow) => ({
                  ...m,
                  material: normalizeTapeMaterialName(m.material),
                }))
              : DEFAULT_MATERIALS.map((m) => ({ material: m.material, quantity: "", percentage: "" })),
          isDayNight: Boolean(p.isDayNight),
          shiftId: p.shiftId,
          shiftName:
            p.shiftName ||
            p.shift?.name ||
            availableShifts.find((s) => s.id === p.shiftId)?.name,
          carriedOverFromShift: p.carriedOverFromShift || undefined,
        }));
        setRecipePlans(loaded);
        const rawStatus = data.plans[0]?.status;
        const currentStatus =
          rawStatus === "APPROVED" ? "APPROVED" : rawStatus === "SUBMITTED" ? "SUBMITTED" : "SAVED";
        setStatus(currentStatus);
        lastSavedPayloadRef.current = JSON.stringify({
          date,
          shiftId,
          status: currentStatus,
          plans: loaded.map((p: any) => ({
            id: p.id,
            recipeQuality: (p.recipeQuality || "").trim(),
            tapeType: p.tapeType,
            rpMode: normalizeRpMode(p.rpMode),
            denier: p.denier !== "" ? Number(p.denier) : null,
            tapeWidth: p.tapeWidth !== "" ? Number(p.tapeWidth) : null,
            strength: p.strength !== "" ? Number(p.strength) : null,
            eloPercent: p.eloPercent !== "" ? Number(p.eloPercent) : null,
            bobbinMarking: p.bobbinMarking,
            colour: p.colour,
            spacerSize: p.spacerSize,
            requiredAsh: p.requiredAsh !== "" ? Number(p.requiredAsh) : null,
            ashPercent: p.ashPercent !== "" ? Number(p.ashPercent) : null,
            plannedQtyKg: p.plannedQtyKg !== "" ? Number(p.plannedQtyKg) : 0,
            omega: p.omega,
            vistPercent: p.vistPercent !== "" ? Number(p.vistPercent) : null,
            remarks: p.remarks,
            materials: p.materials,
            isDayNight: Boolean(p.isDayNight),
            shiftId: p.shiftId || (shiftId !== "ALL" ? shiftId : undefined),
            status: currentStatus,
          })),
        });
      } else if (data && data.recipeQuality) {
        // Backward compatibility with single record
        const singleId = data.id || `temp-${Date.now()}`;
        const single: RecipePlanItem = {
          id: singleId,
          clientUid: data.clientUid || singleId,
          shiftId: data.shiftId || undefined,
          shiftName: data.shiftName || (data.shift?.name) || undefined,
          recipeQuality: data.recipeQuality || "",
          tapeType: data.tapeType || "PP",
          rpMode: normalizeRpMode(data.rpMode),
          denier: data.denier ?? "",
          tapeWidth: data.tapeWidth ?? "",
          strength: data.strength ?? "",
          eloPercent: data.eloPercent ?? "",
          bobbinMarking: data.bobbinMarking || "",
          colour: data.colour || "",
          spacerSize: data.spacerSize || "",
          requiredAsh: data.requiredAsh ?? "",
          ashPercent: data.ashPercent ?? "",
          plannedQtyKg: data.plannedQtyKg ? data.plannedQtyKg : "",
          omega: data.omega || "",
          vistPercent: data.vistPercent ?? "",
          remarks: data.remarks || "",
          materials:
            Array.isArray(data.materials) && data.materials.length > 0
              ? data.materials.map((m: MaterialRow) => ({
                  ...m,
                  material: normalizeTapeMaterialName(m.material),
                }))
              : DEFAULT_MATERIALS.map((m) => ({ material: m.material, quantity: "", percentage: "" })),
          isDayNight: Boolean(data.isDayNight),
          carriedOverFromShift: data.carriedOverFromShift || undefined,
        };
        setRecipePlans([single]);
        const rawStatus = data.status;
        const currentStatus =
          rawStatus === "APPROVED" ? "APPROVED" : rawStatus === "SUBMITTED" ? "SUBMITTED" : "SAVED";
        setStatus(currentStatus);
      } else {
        const defaultShift = availableShifts[0];
        const empty = [createEmptyRecipePlan(1, defaultShift?.id, defaultShift?.name)];
        setRecipePlans(empty);
        setStatus("SAVED");
        lastSavedPayloadRef.current = "";
      }
    } catch (err) {
      console.warn("Authoritative plan load error:", err);
    }
  }, [date, shiftId, availableShifts]);

  const realtime = useProductionRealtime({
    module: "tape-plant",
    sheet: "planning",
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
      loadAuthoritativePlan();
    },
  });

  const realtimeClientIdRef = useRef(realtime.clientId);
  realtimeClientIdRef.current = realtime.clientId;
  const broadcastSyncRef = useRef(realtime.broadcastSync);
  broadcastSyncRef.current = realtime.broadcastSync;
  const markLocalEditRef = useRef(realtime.markLocalEdit);
  markLocalEditRef.current = realtime.markLocalEdit;

  const autoSave = useDebouncedAutoSave({
    delayMs: 1200,
    onSave: async ({ keepalive }) => {
      const current = latestStateRef.current;
      if (
        isReadOnlyRef.current ||
        !isInitialLoadedRef.current ||
        !current.date ||
        !current.shiftId
      ) {
        return "skipped";
      }

      const hasValidRecipe = current.recipePlans.some(
        (p) => p.recipeQuality && p.recipeQuality.trim() !== ""
      );
      if (!hasValidRecipe) return "skipped";

      const targetStatus = current.status === "SUBMITTED" ? "SUBMITTED" : "SAVED";
      const serializedPlans = current.recipePlans.map((p) => ({
        id: p.id,
        recipeQuality: (p.recipeQuality || "").trim(),
        tapeType: p.tapeType,
        rpMode: normalizeRpMode(p.rpMode),
        denier: p.denier !== "" && p.denier !== null && p.denier !== undefined ? Number(p.denier) : null,
        tapeWidth: p.tapeWidth !== "" && p.tapeWidth !== null && p.tapeWidth !== undefined ? Number(p.tapeWidth) : null,
        strength: p.strength !== "" && p.strength !== null && p.strength !== undefined ? Number(p.strength) : null,
        eloPercent: p.eloPercent !== "" && p.eloPercent !== null && p.eloPercent !== undefined ? Number(p.eloPercent) : null,
        bobbinMarking: p.bobbinMarking,
        colour: p.colour,
        spacerSize: p.spacerSize,
        requiredAsh: p.requiredAsh !== "" && p.requiredAsh !== null && p.requiredAsh !== undefined ? Number(p.requiredAsh) : null,
        ashPercent: p.ashPercent !== "" && p.ashPercent !== null && p.ashPercent !== undefined ? Number(p.ashPercent) : null,
        plannedQtyKg: p.plannedQtyKg !== "" && p.plannedQtyKg !== null && p.plannedQtyKg !== undefined ? Number(p.plannedQtyKg) : 0,
        omega: p.omega,
        vistPercent: p.vistPercent !== "" && p.vistPercent !== null && p.vistPercent !== undefined ? Number(p.vistPercent) : null,
        remarks: p.remarks,
        materials: p.materials,
        isDayNight: Boolean(p.isDayNight),
        shiftId: p.shiftId || (current.shiftId !== "ALL" ? current.shiftId : undefined),
        status: targetStatus,
      }));

      const snapshotKey = JSON.stringify({
        date: current.date,
        shiftId: current.shiftId,
        status: targetStatus,
        plans: serializedPlans,
      });
      if (snapshotKey === lastSavedPayloadRef.current) return "skipped";

      const bodyStr = JSON.stringify({
        date: current.date,
        shiftId: current.shiftId,
        status: targetStatus,
        clientId: realtimeClientIdRef.current,
        plans: serializedPlans,
      });

      const res = await fetch("/api/production/tape-plant/planning", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: bodyStr,
        keepalive: keepalive && bodyStr.length <= 60000,
      });
      if (!res.ok) {
        throw new Error(`Auto-save failed (HTTP ${res.status})`);
      }

      const resData = await res.json();
      lastSavedPayloadRef.current = snapshotKey;
      broadcastSyncRef.current?.({
        action: "SAVE",
        date: current.date,
        shift: current.shiftId,
      });

      if (!keepalive && Array.isArray(resData.plans)) {
        setRecipePlans((prev) => {
          let hasIdMismatch = false;
          for (let i = 0; i < prev.length; i++) {
            const match = resData.plans[i];
            if (match && match.id && prev[i].id !== match.id) {
              hasIdMismatch = true;
              break;
            }
          }
          if (!hasIdMismatch) return prev;
          return prev.map((p, i) => {
            const match = resData.plans[i];
            if (match && match.id && p.id !== match.id) {
              return { ...p, id: match.id, clientUid: p.clientUid || p.id };
            }
            return p;
          });
        });
      }
      return "saved";
    },
  });

  const autoSaving = autoSave.isAutoSaving;
  const lastAutoSavedAt = autoSave.lastAutoSavedAt;
  const autoSaveResetRef = useRef(autoSave.reset);
  autoSaveResetRef.current = autoSave.reset;

  const scheduleAutoSave = useCallback(() => {
    lastUserEditTimeRef.current = Date.now();
    markLocalEditRef.current?.();
    autoSave.markDirtyAndSchedule();
  }, [autoSave.markDirtyAndSchedule]);

  // Load plans for the shift
  useEffect(() => {
    if (!date || !shiftId) return;
    isInitialLoadedRef.current = false;
    autoSaveResetRef.current(null);
    setLoading(true);
    loadAuthoritativePlan()
      .catch(() => toast.error("Failed to load Tape Plant plan"))
      .finally(() => {
        setLoading(false);
        isInitialLoadedRef.current = true;
      });
  }, [date, shiftId, loadAuthoritativePlan]);

  // Google Docs-grade catch-up when tab/browser is minimized, backgrounded, or wakes up from sleep
  useEffect(() => {
    const handleVisibilityOrFocus = () => {
      if (
        typeof document !== "undefined" &&
        document.visibilityState === "visible" &&
        !autoSave.isAutoSaving &&
        !autoSave.isDirtyRef.current &&
        Date.now() - lastUserEditTimeRef.current >= 2500
      ) {
        loadAuthoritativePlan();
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityOrFocus);
    window.addEventListener("focus", handleVisibilityOrFocus);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
      window.removeEventListener("focus", handleVisibilityOrFocus);
    };
  }, [loadAuthoritativePlan, autoSave.isAutoSaving, autoSave.isDirtyRef]);

  // Active plan helper
  const currentPlan = recipePlans[activeRecipeIndex] || recipePlans[0] || createEmptyRecipePlan(1);

  const updateCurrentPlan = (updates: Partial<RecipePlanItem>) => {
    setRecipePlans((prev) =>
      prev.map((plan, idx) => (idx === activeRecipeIndex ? { ...plan, ...updates } : plan))
    );
    scheduleAutoSave();
  };

  // Shared builder for auto-populating row parameters & dual-mode blend
  const buildUpdatesFromRecipe = (
    recipe: any,
    plannedQty: number | string,
    overrideMode?: RecipeRpMode
  ): Partial<RecipePlanItem> => {
    const resolvedMode = overrideMode
      ? normalizeRpMode(overrideMode)
      : recipe.rpMode
      ? normalizeRpMode(recipe.rpMode)
      : inferRpModeFromComposition(recipe);

    const activeProfile = resolveRecipeProfileForMode(recipe, resolvedMode);
    const updatedMaterials: MaterialRow[] = buildMaterialsForRecipeMode(
      recipe,
      resolvedMode,
      plannedQty
    );

    return {
      recipeQuality: recipe.code,
      tapeType: recipe.tapeType || "PP",
      rpMode: resolvedMode,
      denier: recipe.denier ?? "",
      tapeWidth: recipe.tapeWidth ?? "",
      strength: recipe.strength ?? "",
      eloPercent:
        recipe.eloPercent !== null && recipe.eloPercent !== undefined
          ? typeof recipe.eloPercent === "number" && recipe.eloPercent < 1
            ? (recipe.eloPercent * 100).toFixed(0)
            : recipe.eloPercent
          : "",
      bobbinMarking: recipe.bobbinMarking || "",
      colour: recipe.colour || "",
      spacerSize: recipe.spacerSize ? String(recipe.spacerSize) : "",
      requiredAsh: recipe.permissibleTapeAsh ?? recipe.requiredAsh ?? "",
      ashPercent:
        activeProfile.actualAshPercent !== undefined && activeProfile.actualAshPercent !== null
          ? activeProfile.actualAshPercent
          : calculateActualAshContent(activeProfile, resolvedMode),
      plannedQtyKg: plannedQty,
      vistPercent: recipe.vistamaxPercent ?? "",
      remarks: recipe.remarks || "",
      materials: updatedMaterials,
    };
  };

  // Auto-fetch and apply master recipe
  const applyRecipeMaster = (recipe: any) => {
    const plannedQty = currentPlan.plannedQtyKg ? currentPlan.plannedQtyKg : "";
    updateCurrentPlan(buildUpdatesFromRecipe(recipe, plannedQty));
    toast.success(`Auto-fetched parameters & formulation for ${recipe.code}`);
  };

  const handleRecipeCodeChange = (newCode: string) => {
    updateCurrentPlan({ recipeQuality: newCode });
    const match = masterRecipes.find(
      (r) => r.code?.toUpperCase() === newCode?.trim().toUpperCase()
    );
    if (match) {
      applyRecipeMaster(match);
    }
  };

  const handlePlannedQtyChange = (newQtyStr: string) => {
    updateCurrentPlan({
      plannedQtyKg: newQtyStr,
      materials: rescaleMaterialsForPlannedQty(currentPlan.materials, newQtyStr),
    });
  };

  const handleMaterialsChange = (newMaterials: MaterialRow[]) => {
    updateCurrentPlan({ materials: newMaterials });
  };

  const handleAddRecipe = () => {
    const nextNum = recipePlans.length + 1;
    const defaultShift = availableShifts[0];
    const newPlan = createEmptyRecipePlan(nextNum, defaultShift?.id, defaultShift?.name);
    setRecipePlans((prev) => [...prev, newPlan]);
    setActiveRecipeIndex(recipePlans.length);
    scheduleAutoSave();
    toast.info(`Added Quality Row #${nextNum}`);
  };

  const handleDuplicateCurrentRecipe = () => {
    const tempId = generateTempId("temp");
    const duplicated: RecipePlanItem = {
      ...JSON.parse(JSON.stringify(currentPlan)),
      id: tempId,
      clientUid: tempId,
      materials: JSON.parse(JSON.stringify(currentPlan.materials)),
    };
    setRecipePlans((prev) => [...prev, duplicated]);
    setActiveRecipeIndex(recipePlans.length);
    scheduleAutoSave();
    toast.success(`Duplicated recipe plan specs as Run #${recipePlans.length + 1}`);
  };

  const handleRemoveRecipe = (indexToRemove: number) => {
    if (recipePlans.length <= 1) {
      toast.error("A shift plan must contain at least 1 recipe.");
      return;
    }
    const removedPlan = recipePlans[indexToRemove];
    setRecipePlans((prev) => prev.filter((_, idx) => idx !== indexToRemove));
    setActiveRecipeIndex((prev) => (prev >= indexToRemove && prev > 0 ? prev - 1 : 0));
    scheduleAutoSave();
    toast.info(`Removed recipe run from shift`);
  };

  const handleSave = async (submitStatus: "SAVED" | "SUBMITTED") => {
    if (isReadOnly) return;
    // Validate each recipe
    for (let i = 0; i < recipePlans.length; i++) {
      const p = recipePlans[i];
      if (!p.recipeQuality || !p.recipeQuality.trim()) {
        toast.error(`Recipe #${i + 1} is missing a Recipe / Quality ID`);
        setActiveRecipeIndex(i);
        return;
      }
    }

    setSaving(true);
    try {
      const payload = {
        date,
        shiftId,
        status: submitStatus,
        clientId: realtime.clientId,
        plans: recipePlans.map((p) => ({
          id: p.id,
          recipeQuality: p.recipeQuality.trim(),
          tapeType: p.tapeType,
          rpMode: normalizeRpMode(p.rpMode),
          denier: p.denier !== "" ? Number(p.denier) : null,
          tapeWidth: p.tapeWidth !== "" ? Number(p.tapeWidth) : null,
          strength: p.strength !== "" ? Number(p.strength) : null,
          eloPercent: p.eloPercent !== "" ? Number(p.eloPercent) : null,
          bobbinMarking: p.bobbinMarking,
          colour: p.colour,
          spacerSize: p.spacerSize,
          requiredAsh: p.requiredAsh !== "" ? Number(p.requiredAsh) : null,
          ashPercent: p.ashPercent !== "" ? Number(p.ashPercent) : null,
          plannedQtyKg: p.plannedQtyKg !== "" ? Number(p.plannedQtyKg) : 0,
          omega: p.omega,
          vistPercent: p.vistPercent !== "" ? Number(p.vistPercent) : null,
          remarks: p.remarks,
          materials: p.materials,
          isDayNight: Boolean(p.isDayNight),
          shiftId: p.shiftId || (shiftId !== "ALL" ? shiftId : undefined),
          status: submitStatus,
        })),
      };

      const res = await fetch("/api/production/tape-plant/planning", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Failed to save plan");
      }

      const resData = await res.json();
      lastSavedPayloadRef.current = JSON.stringify({
        date,
        shiftId,
        status: submitStatus,
        plans: payload.plans,
      });
      autoSave.reset(new Date());
      broadcastSyncRef.current?.({
        action: submitStatus === "SUBMITTED" ? "SUBMIT" : "SAVE",
        date,
        shift: shiftId,
      });

      if (Array.isArray(resData.plans)) {
        setRecipePlans(
          resData.plans.map((p: any) => ({
            id: p.id,
            recipeQuality: p.recipeQuality || "",
            tapeType: p.tapeType || "PP",
            rpMode: normalizeRpMode(p.rpMode),
            denier: p.denier ?? "",
            tapeWidth: p.tapeWidth ?? "",
            strength: p.strength ?? "",
            eloPercent: p.eloPercent ?? "",
            bobbinMarking: p.bobbinMarking || "",
            colour: p.colour || "",
            spacerSize: p.spacerSize || "",
            requiredAsh: p.requiredAsh ?? "",
            ashPercent: p.ashPercent ?? "",
            plannedQtyKg: p.plannedQtyKg ? p.plannedQtyKg : "",
            omega: p.omega || "",
            vistPercent: p.vistPercent ?? "",
            remarks: p.remarks || "",
            materials: Array.isArray(p.materials) && p.materials.length > 0 ? p.materials : DEFAULT_MATERIALS.map((m) => ({ material: m.material, quantity: "", percentage: "" })),
            isDayNight: Boolean(p.isDayNight),
            shiftId: p.shiftId,
            shiftName:
              p.shiftName ||
              p.shift?.name ||
              availableShifts.find((s) => s.id === p.shiftId)?.name,
          }))
        );
      }

      setStatus(submitStatus);
      toast.success(
        submitStatus === "SUBMITTED"
          ? `Shift plan with ${recipePlans.length} recipe(s) submitted successfully`
          : `Shift plan saved (${recipePlans.length} recipes)`
      );
    } catch (err: any) {
      toast.error(err.message || "Failed to save plan");
    } finally {
      setSaving(false);
    }
  };

  // Shift Aggregates
  const totalShiftPlannedKg = recipePlans
    .filter((p) => !p.isDayNight)
    .reduce((sum, p) => sum + (Number(p.plannedQtyKg) || 0), 0);
  const totalDayNightPlannedKg = recipePlans
    .filter((p) => p.isDayNight)
    .reduce((sum, p) => sum + (Number(p.plannedQtyKg) || 0), 0);
  const totalActiveMaterialQty = currentPlan.materials.reduce((sum, m) => sum + (Number(m.quantity) || 0), 0);
  const totalActivePercentage = currentPlan.materials.reduce((sum, m) => sum + (Number(m.percentage) || 0), 0);

  // Check if current recipe matches master catalog
  const matchingMaster = masterRecipes.find(
    (r) => r.code?.toUpperCase() === currentPlan.recipeQuality?.trim().toUpperCase()
  );

  // Shift selection helper for individual rows
  const getRowShiftValue = (plan: RecipePlanItem) => {
    if (plan.isDayNight) return "BOTH";
    if (plan.shiftId) return plan.shiftId;
    const name = (plan.shiftName || "").toLowerCase();
    if (name.includes("night")) {
      const nightShift = availableShifts.find((s) => s.name.toLowerCase().includes("night") || s.id.includes("night"));
      return nightShift ? nightShift.id : "shift_night";
    }
    const dayShift = availableShifts.find((s) => s.name.toLowerCase().includes("day") || s.id.includes("day"));
    return dayShift ? dayShift.id : (availableShifts[0]?.id || "shift_day");
  };

  const handleRowShiftChange = (index: number, value: string) => {
    if (value === "BOTH") {
      updatePlanAt(index, {
        isDayNight: true,
        shiftName: "Day + Night (24h)",
      });
    } else {
      const match = availableShifts.find((s) => s.id === value);
      updatePlanAt(index, {
        isDayNight: false,
        shiftId: value,
        shiftName: match?.name || value,
      });
    }
  };

  // ── Excel-like 2D Arrow Key Grid Navigation ──
  const TOTAL_GRID_COLS = 17;

  const handleGridKeyDown = (
    e: React.KeyboardEvent,
    rowIndex: number,
    colIndex: number
  ) => {
    const target = e.target as HTMLInputElement | HTMLSelectElement;
    const isInput = target instanceof HTMLInputElement;
    const isSelect = target instanceof HTMLSelectElement;

    const focusCell = (r: number, c: number) => {
      if (r < 0 || r >= recipePlans.length || c < 0 || c >= TOTAL_GRID_COLS) return;
      const el = document.querySelector(`[data-grid-cell="${r}-${c}"]`) as HTMLElement;
      if (el) {
        el.focus();
        if (el instanceof HTMLInputElement) {
          el.select();
        }
        el.scrollIntoView({ block: "nearest", inline: "nearest" });
        setActiveRecipeIndex(r);
      }
    };

    if (e.key === "ArrowDown") {
      if (isSelect && e.altKey) return;
      e.preventDefault();
      if (rowIndex < recipePlans.length - 1) {
        focusCell(rowIndex + 1, colIndex);
      }
    } else if (e.key === "ArrowUp") {
      if (isSelect && e.altKey) return;
      e.preventDefault();
      if (rowIndex > 0) {
        focusCell(rowIndex - 1, colIndex);
      }
    } else if (e.key === "ArrowRight") {
      const isAllSelected = isInput && target.selectionStart === 0 && target.selectionEnd === target.value.length;
      const isAtEnd = isInput && target.selectionEnd === target.value.length;
      const isEmpty = target.value === "";

      if (isSelect || isAllSelected || isAtEnd || isEmpty) {
        if (colIndex < TOTAL_GRID_COLS - 1) {
          e.preventDefault();
          focusCell(rowIndex, colIndex + 1);
        } else if (rowIndex < recipePlans.length - 1) {
          e.preventDefault();
          focusCell(rowIndex + 1, 0);
        }
      }
    } else if (e.key === "ArrowLeft") {
      const isAllSelected = isInput && target.selectionStart === 0 && target.selectionEnd === target.value.length;
      const isAtStart = isInput && target.selectionStart === 0;
      const isEmpty = target.value === "";

      if (isSelect || isAllSelected || isAtStart || isEmpty) {
        if (colIndex > 0) {
          e.preventDefault();
          focusCell(rowIndex, colIndex - 1);
        } else if (rowIndex > 0) {
          e.preventDefault();
          focusCell(rowIndex - 1, TOTAL_GRID_COLS - 1);
        }
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (rowIndex < recipePlans.length - 1) {
        focusCell(rowIndex + 1, colIndex);
      }
    }
  };

  // Track which rows have expanded material sub-rows
  const [expandedRows, setExpandedRows] = useState<Set<number>>(new Set());

  const toggleRowExpand = (index: number) => {
    setExpandedRows((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  // Helper to update a specific plan by index (for inline grid editing)
  const updatePlanAt = (index: number, updates: Partial<RecipePlanItem>) => {
    setRecipePlans((prev) =>
      prev.map((plan, idx) => (idx === index ? { ...plan, ...updates } : plan))
    );
    scheduleAutoSave();
  };

  // Handle planned qty change for a specific row (recalculates materials)
  const handlePlannedQtyChangeForRow = (index: number, newQtyStr: string) => {
    const plan = recipePlans[index];
    updatePlanAt(index, {
      plannedQtyKg: newQtyStr,
      materials: rescaleMaterialsForPlannedQty(plan.materials, newQtyStr),
    });
  };

  // Handle recipe code change for a specific row
  const handleRecipeCodeChangeForRow = (index: number, newCode: string) => {
    if (!newCode || !newCode.trim()) {
      updatePlanAt(index, {
        recipeQuality: "",
        tapeType: "PP",
        denier: "",
        tapeWidth: "",
        strength: "",
        eloPercent: "",
        bobbinMarking: "",
        colour: "",
        spacerSize: "",
        requiredAsh: "",
        ashPercent: "",
        plannedQtyKg: "",
        omega: "",
        vistPercent: "",
        remarks: "",
        materials: DEFAULT_MATERIALS.map((m) => ({ material: m.material, quantity: "", percentage: "" })),
      });
      return;
    }

    updatePlanAt(index, { recipeQuality: newCode });
    const match = masterRecipes.find(
      (r) => r.code?.toUpperCase() === newCode?.trim().toUpperCase()
    );
    if (match) {
      applyRecipeMasterForRow(index, match);
    }
  };

  // Apply master recipe to a specific row
  const applyRecipeMasterForRow = (index: number, recipe: any) => {
    const plan = recipePlans[index];
    const plannedQty = plan.plannedQtyKg ? plan.plannedQtyKg : "";
    updatePlanAt(index, buildUpdatesFromRecipe(recipe, plannedQty));
    toast.success(`Auto-fetched parameters & formulation for ${recipe.code}`);
  };

  // Switching With RP / Without RP automatically swaps the quality's dual formulation & recalculates KG
  const handleRowRpModeChange = (index: number, nextMode: RecipeRpMode) => {
    const plan = recipePlans[index];
    const normalizedNext = normalizeRpMode(nextMode);
    const match = masterRecipes.find(
      (r) => r.code?.toUpperCase() === plan.recipeQuality?.trim().toUpperCase()
    );

    if (!match) {
      updatePlanAt(index, { rpMode: normalizedNext });
      return;
    }

    const activeProfile = resolveRecipeProfileForMode(match, normalizedNext);
    const updatedMaterials = buildMaterialsForRecipeMode(
      match,
      normalizedNext,
      plan.plannedQtyKg ?? ""
    );

    updatePlanAt(index, {
      rpMode: normalizedNext,
      requiredAsh: match.permissibleTapeAsh ?? match.requiredAsh ?? plan.requiredAsh,
      ashPercent:
        activeProfile.actualAshPercent !== undefined && activeProfile.actualAshPercent !== null
          ? activeProfile.actualAshPercent
          : calculateActualAshContent(activeProfile, normalizedNext),
      materials: updatedMaterials,
    });
    toast.success(`Switched ${match.code} to ${formatRpModeLabel(normalizedNext)} blend`);
  };

  // Handle bidirectional Qty (KG) <-> % recalculation for a specific material row
  const handleMaterialFieldChangeForRow = (
    index: number,
    mIdx: number,
    field: "material" | "quantity" | "percentage",
    rawValue: string
  ) => {
    const plan = recipePlans[index];
    const updatedMaterials = updateMaterialRowBidirectional(
      plan.materials,
      mIdx,
      field,
      rawValue,
      plan.plannedQtyKg
    );
    updatePlanAt(index, { materials: updatedMaterials });
  };

  // Handle full materials array replacement (e.g. row deletion)
  const handleMaterialsChangeForRow = (index: number, newMaterials: MaterialRow[]) => {
    updatePlanAt(index, { materials: newMaterials });
  };

  // Cell input classes for the grid (comfortably sized for shop-floor legibility)
  const cellInputClass =
    "w-full h-8.5 px-2 text-xs font-mono font-medium text-slate-800 bg-transparent border-0 outline-none focus:bg-sky-50 focus:ring-1 focus:ring-sky-300 rounded transition-colors";
  const cellInputNumClass = `${cellInputClass} text-right tabular-nums`;
  const cellSelectClass =
    "w-full h-8.5 px-2 text-xs font-semibold text-slate-800 bg-transparent border-0 outline-none focus:bg-sky-50 focus:ring-1 focus:ring-sky-300 rounded cursor-pointer transition-colors";

  if (loading) {
    return (
      <div className="flex items-center justify-center p-16 bg-white rounded-xl border border-slate-200">
        <Loader2 className="h-6 w-6 animate-spin text-primary mr-2" />
        <span className="text-sm font-medium text-slate-500">Loading Tape Plant Planning data...</span>
      </div>
    );
  }

  return (
    <div className="space-y-3 w-full min-w-0 max-w-full">
      {/* ── Compact Header Bar ── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-3.5 rounded-xl border border-slate-200 shadow-sm min-w-0">
        {/* Desktop Header Left */}
        <div className="hidden sm:flex items-center gap-3 min-w-0">
          <div className="p-2 bg-slate-100 text-slate-700 rounded-lg border border-slate-200 shrink-0">
            <Layers className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold text-slate-900 tracking-tight">Tape Plant Planning</h2>
              <span
                className={`text-[11px] font-bold uppercase px-2.5 py-0.5 rounded-full border ${
                  status === "APPROVED"
                    ? "bg-emerald-50 text-emerald-700 border-emerald-300"
                    : status === "SUBMITTED"
                    ? "bg-sky-50 text-sky-700 border-sky-200"
                    : "bg-blue-50 text-blue-700 border-blue-200"
                }`}
              >
                {status === "APPROVED" ? "APPROVED • LOCKED" : status === "SUBMITTED" ? "SUBMITTED" : "SAVED"}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-1">
              <span className="font-mono font-bold text-slate-800 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">{date}</span>
              <span className="text-slate-300">•</span>
              <span className="font-mono font-bold text-slate-900">{recipePlans.length} Qualities</span>
              <span className="text-slate-300">•</span>
              <span className="font-mono font-bold text-slate-900">{totalShiftPlannedKg.toLocaleString()} KG</span>
              {totalDayNightPlannedKg > 0 && (
                <>
                  <span className="text-slate-300">•</span>
                  <span className="font-mono font-bold text-amber-700">
                    <SunMedium className="h-3.5 w-3.5 inline mr-0.5" />
                    D+N {totalDayNightPlannedKg.toLocaleString()} KG
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Desktop Header Controls — Zero-CLS Status Strip Decoupled from Actions */}
        <div className="hidden sm:flex flex-col items-end gap-2 shrink-0">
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
            {!isReadOnly && (
              <button type="button" onClick={handleAddRecipe}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-1 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-semibold rounded-lg transition-all h-8.5 cursor-pointer active:scale-95">
                <Plus className="h-3.5 w-3.5" /> Add Quality
              </button>
            )}
            <button type="button" onClick={() => setShowPrintModal(true)}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-semibold rounded-lg transition-all h-8.5 cursor-pointer active:scale-95">
              <Eye className="h-3.5 w-3.5 text-slate-500" /> Print
            </button>
            <button type="button" onClick={handleExportExcel}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-semibold rounded-lg transition-all h-8.5 cursor-pointer active:scale-95">
              <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" /> Excel
            </button>
            {!isReadOnly && (
              <button type="button" disabled={saving} onClick={() => handleSave("SUBMITTED")}
                className="inline-flex items-center justify-center gap-2 px-3.5 py-1 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg shadow-sm transition-all disabled:opacity-50 h-8.5 cursor-pointer active:scale-95">
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle className="h-3.5 w-3.5" />}
                Submit
              </button>
            )}
          </div>
        </div>

        {/* ── Mobile Streamlined Header (< sm) — No Redundant Heading ── */}
        <div className="sm:hidden space-y-2.5 w-full">
          {/* Row 1: Status & Summary Pills */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span
                className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border ${
                  status === "APPROVED"
                    ? "bg-emerald-50 text-emerald-700 border-emerald-300"
                    : status === "SUBMITTED"
                    ? "bg-sky-50 text-sky-700 border-sky-200"
                    : "bg-blue-50 text-blue-700 border-blue-200"
                }`}
              >
                {status === "SUBMITTED" ? "SUBMITTED" : "SAVED"}
              </span>
              <span className="font-mono font-bold text-slate-900 text-[11px] bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                {recipePlans.length} Qualities
              </span>
              <span className="font-mono font-bold text-slate-900 text-[11px] bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                {totalShiftPlannedKg.toLocaleString()} KG
              </span>
            </div>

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

          {/* Row 2: Grid of Action Buttons */}
          <div className={isReadOnly ? "grid grid-cols-2 gap-1.5 pt-2 border-t border-slate-100" : "grid grid-cols-4 gap-1.5 pt-2 border-t border-slate-100"}>
            {!isReadOnly && (
              <button
                type="button"
                onClick={handleAddRecipe}
                className="inline-flex items-center justify-center gap-1 px-1.5 py-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-[11px] font-semibold rounded-lg transition-all cursor-pointer active:scale-95 shadow-2xs"
              >
                <Plus className="h-3.5 w-3.5 text-slate-600" />
                <span>Add</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowPrintModal(true)}
              className="inline-flex items-center justify-center gap-1 px-1.5 py-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-[11px] font-semibold rounded-lg transition-all cursor-pointer active:scale-95 shadow-2xs"
            >
              <Eye className="h-3.5 w-3.5 text-slate-500" />
              <span>Print</span>
            </button>

            <button
              type="button"
              onClick={handleExportExcel}
              className="inline-flex items-center justify-center gap-1 px-1.5 py-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-[11px] font-semibold rounded-lg transition-all cursor-pointer active:scale-95 shadow-2xs"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
              <span>Excel</span>
            </button>

            {!isReadOnly && (
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSave("SUBMITTED")}
                className="inline-flex items-center justify-center gap-1 px-1.5 py-2 bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold rounded-lg shadow-sm transition-all disabled:opacity-50 cursor-pointer active:scale-95"
              >
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle className="h-3.5 w-3.5" />}
                <span>Submit</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ── Excel-Like Data Grid ── */}
      <div
        className={
          isFullscreen
            ? "fixed inset-0 z-50 bg-background flex flex-col p-4 md:p-6 shadow-2xl overflow-hidden"
            : "bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden"
        }
      >
        <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            {/* Top-Left Fullscreen Expand / Collapse Toggle */}
            <button
              type="button"
              onClick={() => setIsFullscreen(!isFullscreen)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 transition-all shadow-2xs cursor-pointer active:scale-95 shrink-0"
              title={isFullscreen ? "Collapse back to normal view (Esc)" : "Expand planning sheet to fullscreen"}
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
              Tape Plant Planning Sheet Grid
            </span>
          </div>
          <span className="text-[11px] text-slate-500 font-medium">
            {recipePlans.length} {recipePlans.length === 1 ? "recipe plan" : "recipe plans"}
          </span>
        </div>

        {/* ── Desktop View (Full Excel Spreadsheet Grid - 100% Intact on md+) ── */}
        <div className={isFullscreen ? "hidden md:block overflow-x-auto overflow-y-auto flex-1 border rounded-lg bg-card" : "hidden md:block overflow-x-auto min-h-[380px]"}>
          <fieldset disabled={isReadOnly} className="border-0 p-0 m-0 min-w-0 block">
          <table className="w-full text-xs border-collapse min-w-[1450px]">
            {/* Column Headers */}
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200">
                <th className="sticky left-0 z-30 bg-slate-50 border-r border-slate-200 px-2 py-2.5 text-center font-bold text-slate-600 uppercase tracking-wider w-10">#</th>
                <th className="sticky left-10 z-30 bg-slate-50 border-r border-slate-200 px-2.5 py-2.5 text-left font-bold text-slate-600 uppercase tracking-wider min-w-[240px]">Quality / Recipe</th>
                <th className="px-2 py-2.5 text-center font-bold text-slate-600 uppercase tracking-wider border-r border-slate-200 w-[110px]">Shift</th>
                <th className="px-2 py-2.5 text-center font-bold text-slate-600 uppercase tracking-wider border-r border-slate-200 w-[75px]">Type</th>
                <th className="px-2 py-2.5 text-center font-bold text-slate-600 uppercase tracking-wider border-r border-slate-200 w-[108px]">RP Mode</th>
                <th className="px-2 py-2.5 text-right font-bold text-slate-600 uppercase tracking-wider border-r border-slate-200 w-[80px]">Denier</th>
                <th className="px-2 py-2.5 text-right font-bold text-slate-600 uppercase tracking-wider border-r border-slate-200 w-[90px]">Width mm</th>
                <th className="px-2 py-2.5 text-right font-bold text-slate-600 uppercase tracking-wider border-r border-slate-200 w-[80px]">Str gpd</th>
                <th className="px-2 py-2.5 text-right font-bold text-slate-600 uppercase tracking-wider border-r border-slate-200 w-[75px]">ELO %</th>
                <th className="px-2.5 py-2.5 text-left font-bold text-slate-600 uppercase tracking-wider border-r border-slate-200 w-[100px]">Bobbin</th>
                <th className="px-2.5 py-2.5 text-left font-bold text-slate-600 uppercase tracking-wider border-r border-slate-200 w-[95px]">Colour</th>
                <th className="px-2.5 py-2.5 text-left font-bold text-slate-600 uppercase tracking-wider border-r border-slate-200 w-[80px]">Spacer</th>
                <th className="px-2 py-2.5 text-right font-bold text-slate-600 uppercase tracking-wider border-r border-slate-200 w-[75px]">Req Ash</th>
                <th className="px-2 py-2.5 text-right font-bold text-slate-600 uppercase tracking-wider border-r border-slate-200 w-[75px]">Ash %</th>
                <th className="px-2.5 py-2.5 text-right font-bold text-slate-900 uppercase tracking-wider border-r border-slate-200 w-[110px] bg-slate-100">Plan KG</th>
                <th className="px-2 py-2.5 text-left font-bold text-slate-600 uppercase tracking-wider border-r border-slate-200 w-[75px]">Omega</th>
                <th className="px-2 py-2.5 text-right font-bold text-slate-600 uppercase tracking-wider border-r border-slate-200 w-[75px]">Vist %</th>
                <th className="px-2.5 py-2.5 text-left font-bold text-slate-600 uppercase tracking-wider border-r border-slate-200 min-w-[140px]">Remarks</th>
                <th className="px-2.5 py-2.5 text-center font-bold text-slate-600 uppercase tracking-wider w-[100px]">Actions</th>
              </tr>
            </thead>

            <tbody>
              {recipePlans.map((plan, index) => {
                const isActive = activeRecipeIndex === index;
                const isExpanded = expandedRows.has(index);
                const rowBg = isActive ? "bg-sky-50/50" : index % 2 === 0 ? "bg-white" : "bg-slate-50/40";
                const rowMaterialTotalQty = round2(plan.materials.reduce((sum, m) => sum + (Number(m.quantity) || 0), 0));
                const rowMaterialTotalPct = round2(plan.materials.reduce((sum, m) => sum + (Number(m.percentage) || 0), 0));

                return (
                  <React.Fragment key={plan.clientUid || plan.id}>
                    {/* ── Main Row ── */}
                    <tr
                      className={`${rowBg} border-b border-slate-100 hover:bg-sky-50/30 transition-colors ${isActive ? "ring-1 ring-inset ring-sky-200" : ""}`}
                      onClick={() => setActiveRecipeIndex(index)}
                    >
                      {/* # */}
                      <td className={`sticky left-0 z-20 ${isActive ? "bg-sky-50" : index % 2 === 0 ? "bg-white" : "bg-slate-50"} border-r border-slate-200 px-2 py-1.5 text-center`}>
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); toggleRowExpand(index); }}
                          className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold transition-all cursor-pointer mx-auto ${
                            isActive
                              ? "bg-sky-500 text-white shadow-sm"
                              : "bg-slate-100 text-slate-600 border border-slate-200 hover:bg-slate-200"
                          }`}
                          title={isExpanded ? "Collapse materials" : "Expand materials"}
                        >
                          {isExpanded ? "▾" : index + 1}
                        </button>
                      </td>

                      {/* Col 0: Quality / Recipe */}
                      <td className={`sticky left-10 z-20 ${isActive ? "bg-sky-50" : index % 2 === 0 ? "bg-white" : "bg-slate-50"} border-r border-slate-200 px-1 py-1 min-w-[240px]`}>
                        <QualityCombobox
                          value={plan.recipeQuality || ""}
                          onChange={(newCode) => handleRecipeCodeChangeForRow(index, newCode)}
                          recipes={masterRecipes}
                          gridCellId={`${index}-0`}
                          rowIndex={index}
                          onFocus={() => setActiveRecipeIndex(index)}
                          onGridKeyDown={handleGridKeyDown}
                          placeholder="— Search / Select Quality —"
                        />
                      </td>

                      {/* Col 1: Shift */}
                      <td className="border-r border-slate-200 px-1 py-1 text-center">
                        <select
                          value={getRowShiftValue(plan)}
                          onChange={(e) => handleRowShiftChange(index, e.target.value)}
                          onFocus={() => setActiveRecipeIndex(index)}
                          className={`w-full h-8.5 px-2 text-xs font-bold rounded border cursor-pointer transition-colors outline-none focus:ring-1 ${
                            plan.isDayNight
                              ? "bg-amber-50 text-amber-900 border-amber-300 focus:ring-amber-400"
                              : (plan.shiftName || "").toLowerCase().includes("night") || plan.shiftId?.toLowerCase().includes("night")
                              ? "bg-purple-50 text-purple-800 border-purple-200 focus:ring-purple-400"
                              : "bg-blue-50 text-blue-800 border-blue-200 focus:ring-blue-400"
                          }`}
                          data-grid-cell={`${index}-1`}
                          onKeyDown={(e) => handleGridKeyDown(e, index, 1)}
                        >
                          {availableShifts.map((s) => {
                            const shortName = s.name.replace(/Shift/i, "").replace(/\(.*?\)/g, "").trim() || s.name;
                            return (
                              <option key={s.id} value={s.id}>
                                {shortName}
                              </option>
                            );
                          })}
                          {allowDayNight && <option value="BOTH">Both (D+N)</option>}
                        </select>
                      </td>

                      {/* Col 2: Type (PP / LPP) */}
                      <td className="border-r border-slate-200 px-1 py-1">
                        <select
                          value={plan.tapeType}
                          onChange={(e) => updatePlanAt(index, { tapeType: e.target.value })}
                          onFocus={() => setActiveRecipeIndex(index)}
                          className={cellSelectClass}
                          data-grid-cell={`${index}-2`}
                          onKeyDown={(e) => handleGridKeyDown(e, index, 2)}
                        >
                          <option value="PP">PP</option>
                          <option value="LPP">LPP</option>
                        </select>
                      </td>

                      {/* Col 3: RP Mode (With RP / Without RP) */}
                      <td className="border-r border-slate-200 px-1 py-1">
                        <select
                          value={normalizeRpMode(plan.rpMode)}
                          onChange={(e) =>
                            handleRowRpModeChange(index, normalizeRpMode(e.target.value))
                          }
                          onFocus={() => setActiveRecipeIndex(index)}
                          className={`w-full h-8.5 px-1.5 text-[11px] font-bold rounded border cursor-pointer transition-colors outline-none focus:ring-1 ${
                            normalizeRpMode(plan.rpMode) === "WITHOUT_RP"
                              ? "bg-amber-50 text-amber-800 border-amber-200 focus:ring-amber-400"
                              : "bg-sky-50 text-sky-800 border-sky-200 focus:ring-sky-400"
                          }`}
                          data-grid-cell={`${index}-3`}
                          onKeyDown={(e) => handleGridKeyDown(e, index, 3)}
                        >
                          <option value="WITH_RP">With RP</option>
                          <option value="WITHOUT_RP">Without RP</option>
                        </select>
                      </td>

                      {/* Col 4: Denier */}
                      <td className="border-r border-slate-200 px-1 py-1">
                        <input type="number" value={plan.denier} placeholder="—"
                          onChange={(e) => updatePlanAt(index, { denier: e.target.value })}
                          onFocus={() => setActiveRecipeIndex(index)}
                          className={cellInputNumClass}
                          data-grid-cell={`${index}-4`}
                          onKeyDown={(e) => handleGridKeyDown(e, index, 4)} />
                      </td>

                      {/* Col 5: Width mm */}
                      <td className="border-r border-slate-200 px-1 py-1">
                        <input type="number" step="0.01" value={plan.tapeWidth} placeholder="—"
                          onChange={(e) => updatePlanAt(index, { tapeWidth: e.target.value })}
                          onFocus={() => setActiveRecipeIndex(index)}
                          className={cellInputNumClass}
                          data-grid-cell={`${index}-5`}
                          onKeyDown={(e) => handleGridKeyDown(e, index, 5)} />
                      </td>

                      {/* Col 6: Str gpd */}
                      <td className="border-r border-slate-200 px-1 py-1">
                        <input type="number" step="0.01" value={plan.strength} placeholder="—"
                          onChange={(e) => updatePlanAt(index, { strength: e.target.value })}
                          onFocus={() => setActiveRecipeIndex(index)}
                          className={cellInputNumClass}
                          data-grid-cell={`${index}-6`}
                          onKeyDown={(e) => handleGridKeyDown(e, index, 6)} />
                      </td>

                      {/* Col 7: ELO % */}
                      <td className="border-r border-slate-200 px-1 py-1">
                        <input type="number" step="0.01" value={plan.eloPercent} placeholder="—"
                          onChange={(e) => updatePlanAt(index, { eloPercent: e.target.value })}
                          onFocus={() => setActiveRecipeIndex(index)}
                          className={cellInputNumClass}
                          data-grid-cell={`${index}-7`}
                          onKeyDown={(e) => handleGridKeyDown(e, index, 7)} />
                      </td>

                      {/* Col 8: Bobbin Marking */}
                      <td className="border-r border-slate-200 px-1 py-1">
                        <input type="text" value={plan.bobbinMarking} placeholder="—"
                          onChange={(e) => updatePlanAt(index, { bobbinMarking: e.target.value })}
                          onFocus={() => setActiveRecipeIndex(index)}
                          className={cellInputClass}
                          data-grid-cell={`${index}-8`}
                          onKeyDown={(e) => handleGridKeyDown(e, index, 8)} />
                      </td>

                      {/* Col 9: Colour */}
                      <td className="border-r border-slate-200 px-1 py-1">
                        <input type="text" value={plan.colour} placeholder="—"
                          onChange={(e) => updatePlanAt(index, { colour: e.target.value })}
                          onFocus={() => setActiveRecipeIndex(index)}
                          className={cellInputClass}
                          data-grid-cell={`${index}-9`}
                          onKeyDown={(e) => handleGridKeyDown(e, index, 9)} />
                      </td>

                      {/* Col 10: Spacer Size */}
                      <td className="border-r border-slate-200 px-1 py-1">
                        <input type="text" value={plan.spacerSize} placeholder="—"
                          onChange={(e) => updatePlanAt(index, { spacerSize: e.target.value })}
                          onFocus={() => setActiveRecipeIndex(index)}
                          className={cellInputClass}
                          data-grid-cell={`${index}-10`}
                          onKeyDown={(e) => handleGridKeyDown(e, index, 10)} />
                      </td>

                      {/* Col 11: Required Ash */}
                      <td className="border-r border-slate-200 px-1 py-1">
                        <input type="number" step="0.01" value={plan.requiredAsh} placeholder="—"
                          onChange={(e) => updatePlanAt(index, { requiredAsh: e.target.value })}
                          onFocus={() => setActiveRecipeIndex(index)}
                          className={cellInputNumClass}
                          data-grid-cell={`${index}-11`}
                          onKeyDown={(e) => handleGridKeyDown(e, index, 11)} />
                      </td>

                      {/* Col 12: Ash % */}
                      <td className="border-r border-slate-200 px-1 py-1">
                        <input type="number" step="0.01" value={plan.ashPercent} placeholder="—"
                          onChange={(e) => updatePlanAt(index, { ashPercent: e.target.value })}
                          onFocus={() => setActiveRecipeIndex(index)}
                          className={cellInputNumClass}
                          data-grid-cell={`${index}-12`}
                          onKeyDown={(e) => handleGridKeyDown(e, index, 12)} />
                      </td>

                      {/* Col 13: Planned KG — highlighted */}
                      <td className="border-r border-slate-200 px-1 py-1 bg-slate-50">
                        <input type="number" value={plan.plannedQtyKg} placeholder="—"
                          onChange={(e) => handlePlannedQtyChangeForRow(index, e.target.value)}
                          onFocus={() => setActiveRecipeIndex(index)}
                          className={`${cellInputNumClass} font-bold text-slate-900 bg-white border border-slate-200 rounded`}
                          data-grid-cell={`${index}-13`}
                          onKeyDown={(e) => handleGridKeyDown(e, index, 13)} />
                      </td>

                      {/* Col 14: Omega */}
                      <td className="border-r border-slate-200 px-1 py-1">
                        <input type="text" value={plan.omega} placeholder="—"
                          onChange={(e) => updatePlanAt(index, { omega: e.target.value })}
                          onFocus={() => setActiveRecipeIndex(index)}
                          className={cellInputClass}
                          data-grid-cell={`${index}-14`}
                          onKeyDown={(e) => handleGridKeyDown(e, index, 14)} />
                      </td>

                      {/* Col 15: Vist % */}
                      <td className="border-r border-slate-200 px-1 py-1">
                        <input type="number" step="0.01" value={plan.vistPercent} placeholder="—"
                          onChange={(e) => updatePlanAt(index, { vistPercent: e.target.value })}
                          onFocus={() => setActiveRecipeIndex(index)}
                          className={cellInputNumClass}
                          data-grid-cell={`${index}-15`}
                          onKeyDown={(e) => handleGridKeyDown(e, index, 15)} />
                      </td>

                      {/* Col 16: Remarks */}
                      <td className="border-r border-slate-200 px-1 py-1">
                        <input type="text" value={plan.remarks} placeholder="Notes…"
                          onChange={(e) => updatePlanAt(index, { remarks: e.target.value })}
                          onFocus={() => setActiveRecipeIndex(index)}
                          className={cellInputClass}
                          data-grid-cell={`${index}-16`}
                          onKeyDown={(e) => handleGridKeyDown(e, index, 16)} />
                      </td>

                      {/* Actions */}
                      <td className="px-1.5 py-1">
                        <div className="flex items-center justify-center gap-1">
                          <button type="button" onClick={(e) => { e.stopPropagation(); toggleRowExpand(index); }}
                            className={`p-1.5 rounded transition-colors cursor-pointer ${isExpanded ? "text-sky-600 bg-sky-50" : "text-slate-400 hover:text-sky-600 hover:bg-sky-50"}`}
                            title="Toggle material formula">
                            <FlaskConical className="h-4 w-4" />
                          </button>
                          {!isReadOnly && (
                            <button type="button" onClick={(e) => { e.stopPropagation(); const dup = { ...JSON.parse(JSON.stringify(plan)), id: generateTempId("temp") }; setRecipePlans((prev) => [...prev.slice(0, index + 1), dup, ...prev.slice(index + 1)]); setActiveRecipeIndex(index + 1); toast.info(`Duplicated quality as row #${index + 2}`); }}
                              className="p-1.5 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                              title="Duplicate row">
                              <Copy className="h-4 w-4" />
                            </button>
                          )}
                          {!isReadOnly && recipePlans.length > 1 && (canDelete || !plan.id || String(plan.id).startsWith("temp")) && (
                            <button type="button" onClick={(e) => { e.stopPropagation(); handleRemoveRecipe(index); }}
                              className="p-1.5 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
                              title="Remove row">
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>

                    {/* ── Expandable Materials Sub-Row (Pinned compact sticky panel, zero horizontal scroll) ── */}
                    {isExpanded && (
                      <tr className={`${isActive ? "bg-sky-50/25" : "bg-slate-50/60"} border-b border-slate-200`}>
                        <td colSpan={19} className="p-0">
                          <div className="sticky left-0 z-10 w-[min(480px,calc(100vw-2rem))] px-3 py-2">
                            <div className="bg-white border border-slate-200 rounded-lg shadow-xs overflow-hidden">
                              <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-slate-50 border-b border-slate-200">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <FlaskConical className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                                  <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wide truncate">
                                    {plan.recipeQuality || `Row #${index + 1}`}
                                  </span>
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <span
                                    className={`text-[11px] font-mono font-bold px-1.5 py-0.5 rounded border ${
                                      rowMaterialTotalPct === 100
                                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                        : rowMaterialTotalPct > 100
                                        ? "bg-red-50 text-red-700 border-red-200"
                                        : "bg-slate-100 text-slate-600 border-slate-200"
                                    }`}
                                  >
                                    {rowMaterialTotalPct.toFixed(1)}%
                                  </span>
                                  <span className="text-[11px] font-mono font-semibold text-slate-600">
                                    = {rowMaterialTotalQty.toLocaleString()} KG
                                  </span>
                                </div>
                              </div>

                              <table className="w-full text-[11px] border-collapse table-fixed">
                                <thead>
                                  <tr className="bg-slate-100/80 border-b border-slate-200">
                                    <th className="px-2 py-1 text-left font-bold text-slate-600 border-r border-slate-200">Material</th>
                                    <th className="px-2 py-1 text-right font-bold text-slate-600 border-r border-slate-200 w-[108px]">Qty (KG)</th>
                                    <th className="px-2 py-1 text-right font-bold text-slate-600 w-[82px]">%</th>
                                    {!isReadOnly && <th className="w-[30px]" />}
                                  </tr>
                                </thead>
                                <tbody>
                                  {plan.materials.map((m, mIdx) => (
                                    <tr key={mIdx} className="border-t border-slate-100 hover:bg-sky-50/40">
                                      <td className="px-1.5 py-0.5 border-r border-slate-200">
                                        <input
                                          type="text"
                                          value={m.material}
                                          onChange={(e) => handleMaterialFieldChangeForRow(index, mIdx, "material", e.target.value)}
                                          className="w-full h-6 px-1 text-[11px] font-semibold text-slate-800 bg-transparent outline-none focus:bg-sky-50 rounded"
                                        />
                                      </td>
                                      <td className="px-1.5 py-0.5 border-r border-slate-200">
                                        <input
                                          type="number"
                                          step="0.01"
                                          value={m.quantity}
                                          placeholder="0"
                                          onChange={(e) => handleMaterialFieldChangeForRow(index, mIdx, "quantity", e.target.value)}
                                          className="w-full h-6 px-1 text-[11px] font-mono text-slate-800 bg-transparent outline-none focus:bg-sky-50 rounded text-right tabular-nums"
                                        />
                                      </td>
                                      <td className="px-1.5 py-0.5">
                                        <input
                                          type="number"
                                          step="0.01"
                                          value={m.percentage}
                                          placeholder="0"
                                          onChange={(e) => handleMaterialFieldChangeForRow(index, mIdx, "percentage", e.target.value)}
                                          className="w-full h-6 px-1 text-[11px] font-mono text-slate-800 bg-transparent outline-none focus:bg-sky-50 rounded text-right tabular-nums"
                                        />
                                      </td>
                                      {!isReadOnly && (
                                        <td className="px-1 py-0.5 text-center border-l border-slate-100">
                                          <button
                                            type="button"
                                            onClick={() => handleMaterialsChangeForRow(index, plan.materials.filter((_, i) => i !== mIdx))}
                                            className="text-slate-300 hover:text-red-500 p-0.5 rounded transition-colors cursor-pointer"
                                            title="Remove material"
                                          >
                                            <Trash2 className="h-3 w-3" />
                                          </button>
                                        </td>
                                      )}
                                    </tr>
                                  ))}
                                </tbody>
                              </table>

                              {!isReadOnly && (
                                <div className="px-2 py-1 bg-slate-50/70 border-t border-slate-200 flex items-center justify-between">
                                  <button
                                    type="button"
                                    onClick={() => updatePlanAt(index, { materials: [...plan.materials, { material: "", quantity: "", percentage: "" }] })}
                                    className="text-[11px] font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 px-2 py-0.5 rounded transition-colors cursor-pointer inline-flex items-center gap-1 border border-slate-200 bg-white"
                                  >
                                    <Plus className="h-3 w-3" /> Add Material
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => toggleRowExpand(index)}
                                    className="text-[11px] font-medium text-slate-500 hover:text-slate-800 px-1.5 py-0.5 rounded cursor-pointer"
                                  >
                                    Close
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>

            {/* Footer row — Add Quality */}
            {!isReadOnly && (
              <tfoot>
                <tr className="border-t border-slate-200 bg-slate-50/50">
                  <td className="sticky left-0 z-20 bg-slate-50 border-r border-slate-200"></td>
                  <td colSpan={18} className="px-3.5 py-2.5">
                    <button type="button" onClick={handleAddRecipe}
                      className="text-xs font-semibold text-slate-700 hover:text-slate-900 hover:bg-slate-100 px-3 py-1.5 rounded-lg border border-slate-200 bg-white transition-colors inline-flex items-center gap-1.5 cursor-pointer shadow-sm">
                      <Plus className="h-3.5 w-3.5" /> Add Quality Row
                    </button>
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
          </fieldset>
        </div>

        {/* ── Mobile View (App-Like Cards - Dedicated Touch UX on < md) ── */}
        <div className={isFullscreen ? "md:hidden overflow-y-auto flex-1 p-3 space-y-3.5 bg-slate-50/70" : "md:hidden p-3 space-y-3.5 bg-slate-50/70"}>
          <fieldset disabled={isReadOnly} className="space-y-3.5 border-0 p-0 m-0 min-w-0 block">
          {recipePlans.map((plan, index) => {
            const isActive = activeRecipeIndex === index;
            const isExpanded = expandedRows.has(index);
            const rowMaterialTotalQty = round2(plan.materials.reduce((sum, m) => sum + (Number(m.quantity) || 0), 0));
            const rowMaterialTotalPct = round2(plan.materials.reduce((sum, m) => sum + (Number(m.percentage) || 0), 0));

            return (
              <div
                key={plan.clientUid || plan.id}
                className={`rounded-xl border transition-all shadow-xs overflow-hidden bg-white ${
                  isActive
                    ? "border-sky-400 ring-2 ring-sky-100"
                    : "border-slate-200"
                }`}
                onClick={() => setActiveRecipeIndex(index)}
              >
                {/* Mobile Card Header */}
                <div className="bg-slate-100/70 px-3.5 py-2.5 border-b border-slate-200 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-6 h-6 rounded-full bg-slate-900 text-white flex items-center justify-center text-xs font-bold shrink-0">
                      {index + 1}
                    </span>
                    <span className="text-xs font-bold text-slate-800 truncate">
                      {plan.recipeQuality || `Quality #${index + 1}`}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded border uppercase ${
                        plan.isDayNight
                          ? "bg-amber-50 text-amber-900 border-amber-300"
                          : (plan.shiftName || "").toLowerCase().includes("night") || plan.shiftId?.toLowerCase().includes("night")
                          ? "bg-purple-50 text-purple-800 border-purple-200"
                          : "bg-blue-50 text-blue-800 border-blue-200"
                      }`}
                    >
                      {plan.isDayNight ? "Both (D+N)" : plan.shiftName?.replace(/Shift/i, "").trim() || "Day"}
                    </span>

                    {!isReadOnly && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          const dup = {
                            ...JSON.parse(JSON.stringify(plan)),
                            id: generateTempId("temp"),
                          };
                          setRecipePlans((prev) => [
                            ...prev.slice(0, index + 1),
                            dup,
                            ...prev.slice(index + 1),
                          ]);
                          setActiveRecipeIndex(index + 1);
                          toast.info(`Duplicated quality as row #${index + 2}`);
                        }}
                        className="p-1.5 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition-colors"
                        title="Duplicate Quality"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                    )}

                    {!isReadOnly && recipePlans.length > 1 && (canDelete || !plan.id || String(plan.id).startsWith("temp")) && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRemoveRecipe(index);
                        }}
                        className="p-1.5 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                        title="Delete Quality"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Mobile Card Content */}
                <div className="p-3.5 space-y-3">
                  {/* Quality / Recipe Selection */}
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                      Quality / Recipe
                    </label>
                    <QualityCombobox
                      value={plan.recipeQuality || ""}
                      onChange={(newCode) => handleRecipeCodeChangeForRow(index, newCode)}
                      recipes={masterRecipes}
                      rowIndex={index}
                      onFocus={() => setActiveRecipeIndex(index)}
                      placeholder="— Search / Select Quality —"
                      className="w-full text-xs font-semibold"
                    />
                  </div>

                  {/* Primary Target Specs: Shift, Tape Type, RP Mode, Plan KG */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                        Shift
                      </label>
                      <select
                        value={getRowShiftValue(plan)}
                        onChange={(e) => handleRowShiftChange(index, e.target.value)}
                        onFocus={() => setActiveRecipeIndex(index)}
                        className="w-full h-9 px-2 text-xs font-bold rounded-lg border border-slate-200 bg-slate-50 text-slate-800 outline-none focus:ring-1 focus:ring-sky-400"
                      >
                        {availableShifts.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name.replace(/Shift/i, "").trim()}
                          </option>
                        ))}
                        {allowDayNight && <option value="BOTH">Both (D+N)</option>}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                        Type
                      </label>
                      <select
                        value={plan.tapeType}
                        onChange={(e) => updatePlanAt(index, { tapeType: e.target.value })}
                        onFocus={() => setActiveRecipeIndex(index)}
                        className="w-full h-9 px-2 text-xs font-bold rounded-lg border border-slate-200 bg-slate-50 text-slate-800 outline-none focus:ring-1 focus:ring-sky-400"
                      >
                        <option value="PP">PP</option>
                        <option value="LPP">LPP</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                        RP Mode
                      </label>
                      <select
                        value={normalizeRpMode(plan.rpMode)}
                        onChange={(e) =>
                          handleRowRpModeChange(index, normalizeRpMode(e.target.value))
                        }
                        onFocus={() => setActiveRecipeIndex(index)}
                        className={`w-full h-9 px-2 text-xs font-bold rounded-lg border outline-none focus:ring-1 ${
                          normalizeRpMode(plan.rpMode) === "WITHOUT_RP"
                            ? "border-amber-200 bg-amber-50 text-amber-800 focus:ring-amber-400"
                            : "border-sky-200 bg-sky-50 text-sky-800 focus:ring-sky-400"
                        }`}
                      >
                        <option value="WITH_RP">With RP</option>
                        <option value="WITHOUT_RP">Without RP</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-slate-700 uppercase tracking-wider mb-1">
                        Plan (KG)
                      </label>
                      <input
                        type="number"
                        value={plan.plannedQtyKg}
                        placeholder="0"
                        onChange={(e) => handlePlannedQtyChangeForRow(index, e.target.value)}
                        onFocus={() => setActiveRecipeIndex(index)}
                        className="w-full h-9 px-2 text-xs font-mono font-bold text-right rounded-lg border border-sky-300 bg-sky-50/50 text-sky-950 outline-none focus:ring-2 focus:ring-sky-400"
                      />
                    </div>
                  </div>

                  {/* Tape Physical Specs Grid */}
                  <div className="bg-slate-50/80 p-2.5 rounded-lg border border-slate-200/80">
                    <span className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-2">
                      Tape Physical Parameters
                    </span>
                    <div className="grid grid-cols-4 gap-2 text-center">
                      <div>
                        <span className="block text-[10px] text-slate-500 font-medium mb-1">Denier</span>
                        <input
                          type="number"
                          value={plan.denier}
                          placeholder="—"
                          onChange={(e) => updatePlanAt(index, { denier: e.target.value })}
                          onFocus={() => setActiveRecipeIndex(index)}
                          className="w-full h-8 px-1 text-xs font-mono font-bold text-center rounded border border-slate-200 bg-white"
                        />
                      </div>
                      <div>
                        <span className="block text-[10px] text-slate-500 font-medium mb-1">Width mm</span>
                        <input
                          type="number"
                          step="0.01"
                          value={plan.tapeWidth}
                          placeholder="—"
                          onChange={(e) => updatePlanAt(index, { tapeWidth: e.target.value })}
                          onFocus={() => setActiveRecipeIndex(index)}
                          className="w-full h-8 px-1 text-xs font-mono font-bold text-center rounded border border-slate-200 bg-white"
                        />
                      </div>
                      <div>
                        <span className="block text-[10px] text-slate-500 font-medium mb-1">Str (gpd)</span>
                        <input
                          type="number"
                          step="0.01"
                          value={plan.strength}
                          placeholder="—"
                          onChange={(e) => updatePlanAt(index, { strength: e.target.value })}
                          onFocus={() => setActiveRecipeIndex(index)}
                          className="w-full h-8 px-1 text-xs font-mono font-bold text-center rounded border border-slate-200 bg-white"
                        />
                      </div>
                      <div>
                        <span className="block text-[10px] text-slate-500 font-medium mb-1">ELO %</span>
                        <input
                          type="number"
                          step="0.01"
                          value={plan.eloPercent}
                          placeholder="—"
                          onChange={(e) => updatePlanAt(index, { eloPercent: e.target.value })}
                          onFocus={() => setActiveRecipeIndex(index)}
                          className="w-full h-8 px-1 text-xs font-mono font-bold text-center rounded border border-slate-200 bg-white"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Operational Settings: Bobbin, Colour, Spacer, Ash %, Omega, Vist */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[10px] text-slate-500 font-medium mb-0.5">Bobbin Marking</label>
                      <input
                        type="text"
                        value={plan.bobbinMarking}
                        placeholder=""
                        onChange={(e) => updatePlanAt(index, { bobbinMarking: e.target.value })}
                        onFocus={() => setActiveRecipeIndex(index)}
                        className="w-full h-8 px-2 text-xs rounded border border-slate-200 bg-white"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] text-slate-500 font-medium mb-0.5">Colour</label>
                      <input
                        type="text"
                        value={plan.colour}
                        placeholder=""
                        onChange={(e) => updatePlanAt(index, { colour: e.target.value })}
                        onFocus={() => setActiveRecipeIndex(index)}
                        className="w-full h-8 px-2 text-xs rounded border border-slate-200 bg-white"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] text-slate-500 font-medium mb-0.5">Spacer Size</label>
                      <input
                        type="text"
                        value={plan.spacerSize}
                        placeholder="—"
                        onChange={(e) => updatePlanAt(index, { spacerSize: e.target.value })}
                        onFocus={() => setActiveRecipeIndex(index)}
                        className="w-full h-8 px-2 text-xs rounded border border-slate-200 bg-white"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] text-slate-500 font-medium mb-0.5">Req Ash %</label>
                      <input
                        type="number"
                        step="0.01"
                        value={plan.requiredAsh}
                        placeholder="—"
                        onChange={(e) => updatePlanAt(index, { requiredAsh: e.target.value })}
                        onFocus={() => setActiveRecipeIndex(index)}
                        className="w-full h-8 px-2 text-xs rounded border border-slate-200 bg-white font-mono text-right"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] text-slate-500 font-medium mb-0.5">Actual Ash %</label>
                      <input
                        type="number"
                        step="0.01"
                        value={plan.ashPercent}
                        placeholder="—"
                        onChange={(e) => updatePlanAt(index, { ashPercent: e.target.value })}
                        onFocus={() => setActiveRecipeIndex(index)}
                        className="w-full h-8 px-2 text-xs rounded border border-slate-200 bg-white font-mono text-right"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] text-slate-500 font-medium mb-0.5">Omega / Vist %</label>
                      <div className="grid grid-cols-2 gap-1">
                        <input
                          type="text"
                          value={plan.omega}
                          placeholder="Omega"
                          onChange={(e) => updatePlanAt(index, { omega: e.target.value })}
                          onFocus={() => setActiveRecipeIndex(index)}
                          className="w-full h-8 px-1 text-xs rounded border border-slate-200 bg-white"
                        />
                        <input
                          type="number"
                          step="0.01"
                          value={plan.vistPercent}
                          placeholder="Vist %"
                          onChange={(e) => updatePlanAt(index, { vistPercent: e.target.value })}
                          onFocus={() => setActiveRecipeIndex(index)}
                          className="w-full h-8 px-1 text-xs rounded border border-slate-200 bg-white font-mono text-right"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Remarks */}
                  <div>
                    <input
                      type="text"
                      value={plan.remarks}
                      placeholder="Remarks / shift notes…"
                      onChange={(e) => updatePlanAt(index, { remarks: e.target.value })}
                      onFocus={() => setActiveRecipeIndex(index)}
                      className="w-full h-8 px-2 text-xs rounded border border-slate-200 bg-slate-50/50"
                    />
                  </div>

                  {/* Material Composition Accordion */}
                  <div className="border border-slate-200 rounded-lg overflow-hidden bg-slate-50/40">
                    <button
                      type="button"
                      onClick={() => toggleRowExpand(index)}
                      className="w-full px-3 py-2 flex items-center justify-between text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200/70 transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-1.5">
                        <FlaskConical className="h-3.5 w-3.5 text-purple-600" />
                        <span>Materials ({plan.materials.length})</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span
                          className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded border ${
                            rowMaterialTotalPct === 100
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : rowMaterialTotalPct > 100
                              ? "bg-red-50 text-red-700 border-red-200"
                              : "bg-slate-100 text-slate-700 border-slate-300"
                          }`}
                        >
                          {rowMaterialTotalPct.toFixed(1)}% ({rowMaterialTotalQty.toLocaleString()} KG)
                        </span>
                        {isExpanded ? <ChevronUp className="h-3.5 w-3.5 text-slate-500" /> : <ChevronDown className="h-3.5 w-3.5 text-slate-500" />}
                      </div>
                    </button>

                    {isExpanded && (
                      <div className="p-2.5 space-y-2 bg-white border-t border-slate-200">
                        <div className="grid grid-cols-12 gap-1.5 text-[10px] font-bold text-slate-500 uppercase px-1">
                          <div className="col-span-5">Material</div>
                          <div className="col-span-4 text-right">Qty (KG)</div>
                          <div className="col-span-2 text-right">%</div>
                          <div className="col-span-1"></div>
                        </div>

                        {plan.materials.map((m, mIdx) => (
                          <div key={mIdx} className="grid grid-cols-12 gap-1.5 items-center">
                            <div className="col-span-5">
                              <input
                                type="text"
                                value={m.material}
                                placeholder="Material"
                                onChange={(e) => handleMaterialFieldChangeForRow(index, mIdx, "material", e.target.value)}
                                className="w-full h-8 px-2 text-xs font-semibold rounded border border-slate-200 bg-slate-50/70"
                              />
                            </div>
                            <div className="col-span-4">
                              <input
                                type="number"
                                step="0.01"
                                value={m.quantity}
                                placeholder="0"
                                onChange={(e) => handleMaterialFieldChangeForRow(index, mIdx, "quantity", e.target.value)}
                                className="w-full h-8 px-1.5 text-xs font-mono text-right rounded border border-slate-200 bg-white"
                              />
                            </div>
                            <div className="col-span-2">
                              <input
                                type="number"
                                step="0.01"
                                value={m.percentage}
                                placeholder="0"
                                onChange={(e) => handleMaterialFieldChangeForRow(index, mIdx, "percentage", e.target.value)}
                                className="w-full h-8 px-1 text-xs font-mono text-right rounded border border-slate-200 bg-white"
                              />
                            </div>
                            <div className="col-span-1 text-center">
                              {!isReadOnly && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const newMats = plan.materials.filter((_, i) => i !== mIdx);
                                    handleMaterialsChangeForRow(index, newMats);
                                  }}
                                  className="text-slate-400 hover:text-red-500 p-1"
                                  title="Delete Material"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          </div>
                        ))}

                        {!isReadOnly && (
                          <button
                            type="button"
                            onClick={() =>
                              updatePlanAt(index, {
                                materials: [...plan.materials, { material: "", quantity: "", percentage: "" }],
                              })
                            }
                            className="w-full py-1.5 text-xs font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 rounded-lg border border-dashed border-slate-300 flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            Add Material Item
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
          </fieldset>

          {/* Mobile Add Quality Button & Summary Card */}
          <div className="p-3 bg-white rounded-xl border border-slate-200 shadow-xs flex flex-col gap-2">
            {!isReadOnly && (
              <button
                type="button"
                onClick={handleAddRecipe}
                className="w-full py-2.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-xs transition-colors cursor-pointer active:scale-98"
              >
                <Plus className="h-4 w-4" />
                Add Quality Row
              </button>
            )}
            <div className="flex items-center justify-between text-xs text-slate-500 px-1 pt-1 border-t border-slate-100">
              <span>Total Plans: <strong className="text-slate-800">{recipePlans.length}</strong></span>
              <span>Total Target: <strong className="text-slate-900">{totalShiftPlannedKg.toLocaleString()} KG</strong></span>
            </div>
          </div>
        </div>
      </div>

      {/* Print Preview Modal (untouched) */}
      <PlanningPrintPreviewModal
        open={showPrintModal}
        onClose={() => setShowPrintModal(false)}
        date={date}
        shiftName={shiftName}
        status={status}
        plans={recipePlans}
        shifts={availableShifts}
      />
    </div>
  );
}
