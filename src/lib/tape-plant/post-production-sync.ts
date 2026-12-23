export const TAPE_PLANT_HOURLY_CAPACITY_KG = 850;
export const TAPE_PLANT_SHIFT_HOURS = 12;
export const TAPE_PLANT_PP_SHIFT_CAPACITY_KG = 10302; // 12h capacity for PP qualities
export const TAPE_PLANT_LPP_SHIFT_CAPACITY_KG = 8907; // 12h capacity for LPP qualities
export const TAPE_PLANT_SHIFT_CAPACITY_KG = TAPE_PLANT_PP_SHIFT_CAPACITY_KG;

export type TapePlantQualityCategory = "LPP" | "PP";

export function getTapePlantQualityCategory(
  recipeQuality?: string | null
): TapePlantQualityCategory {
  const upper = (recipeQuality || "").toUpperCase();
  return upper.includes("LPP") ? "LPP" : "PP";
}

export function resolveTapePlantShiftMultiplier(options?: {
  shiftId?: string | null;
  shiftName?: string | null;
  shiftCount?: number;
}): number {
  if (typeof options?.shiftCount === "number" && options.shiftCount > 0) {
    return options.shiftCount;
  }
  const idUpper = (options?.shiftId || "").trim().toUpperCase();
  const nameUpper = (options?.shiftName || "").trim().toUpperCase();
  const isAllShifts =
    idUpper === "ALL" ||
    nameUpper === "ALL" ||
    nameUpper.includes("DAY + NIGHT") ||
    nameUpper.includes("24H") ||
    nameUpper.includes("ALL SHIFTS");
  return isAllShifts ? 2 : 1;
}

/**
 * Resolves Tape Plant 12h (or scaled multi-shift / 24h) machine capacity in KG:
 * - PP qualities: 10,302 KG per 12h shift (20,604 KG in 24h ALL view)
 * - LPP qualities: 8,907 KG per 12h shift (17,814 KG in 24h ALL view)
 */
export function resolveTapePlantCapacityKg(options?: {
  recipeQuality?: string | null;
  category?: TapePlantQualityCategory;
  shiftId?: string | null;
  shiftName?: string | null;
  shiftCount?: number;
}): number {
  const cat = options?.category ?? getTapePlantQualityCategory(options?.recipeQuality);
  const baseCapacity =
    cat === "LPP" ? TAPE_PLANT_LPP_SHIFT_CAPACITY_KG : TAPE_PLANT_PP_SHIFT_CAPACITY_KG;
  return baseCapacity * resolveTapePlantShiftMultiplier(options);
}

/**
 * Calculates Tape Plant efficiency % as (actualDoneKg / capacityKg) * 100 rounded to 1 decimal.
 */
export function computeTapePlantEfficiency(
  productionDoneKg: number,
  capacityKg: number = TAPE_PLANT_PP_SHIFT_CAPACITY_KG
): number {
  if (!Number.isFinite(productionDoneKg) || productionDoneKg <= 0 || capacityKg <= 0) {
    return 0;
  }
  return Number(((productionDoneKg / capacityKg) * 100).toFixed(1));
}

export interface TapePlantEfficiencyBreakdown {
  overallEfficiency: number;
  ppDoneKg: number;
  lppDoneKg: number;
  ppCapacityKg: number;
  lppCapacityKg: number;
  ppEfficiency: number;
  lppEfficiency: number;
  hasPp: boolean;
  hasLpp: boolean;
}

/**
 * Calculates per-category and overall Tape Plant efficiency against the available
 * shift hours (12h per single shift, 24h for ALL Day+Night, N*12h for multi-shift reports):
 * - Single 12h shift: PP uses 10,302 KG base, LPP uses 8,907 KG base
 * - Combined 24h (ALL): 20,604 KG PP base, 17,814 KG LPP base
 * - Combined utilization = (ppDone / ppCapacityKg + lppDone / lppCapacityKg) * 100
 *   (So 9,142 KG PP in Day [88.7%] + 7,776 KG LPP in Night [87.3%] = 88.0% in 24h ALL view,
 *   never double-divided into 44% across 48h.)
 */
export function computeTapePlantShiftEfficiencyBreakdown(
  entries: ReadonlyArray<{
    recipeQuality?: string | null;
    productionDoneKg?: number | string | null;
  }>,
  options?: {
    shiftId?: string | null;
    shiftName?: string | null;
    shiftCount?: number;
  }
): TapePlantEfficiencyBreakdown {
  const ppCapacityKg = resolveTapePlantCapacityKg({ ...options, category: "PP" });
  const lppCapacityKg = resolveTapePlantCapacityKg({ ...options, category: "LPP" });

  let ppDoneKg = 0;
  let lppDoneKg = 0;

  for (const entry of entries) {
    const done = Number(entry?.productionDoneKg) || 0;
    if (done <= 0) continue;
    if (getTapePlantQualityCategory(entry?.recipeQuality) === "LPP") {
      lppDoneKg += done;
    } else {
      ppDoneKg += done;
    }
  }

  const hasPp = ppDoneKg > 0;
  const hasLpp = lppDoneKg > 0;
  const ppEfficiency = hasPp ? computeTapePlantEfficiency(ppDoneKg, ppCapacityKg) : 0;
  const lppEfficiency = hasLpp ? computeTapePlantEfficiency(lppDoneKg, lppCapacityKg) : 0;

  const rawTotalPct =
    (hasPp && ppCapacityKg > 0 ? (ppDoneKg / ppCapacityKg) * 100 : 0) +
    (hasLpp && lppCapacityKg > 0 ? (lppDoneKg / lppCapacityKg) * 100 : 0);
  const overallEfficiency = rawTotalPct > 0 ? Number(rawTotalPct.toFixed(1)) : 0;

  return {
    overallEfficiency,
    ppDoneKg: round2(ppDoneKg),
    lppDoneKg: round2(lppDoneKg),
    ppCapacityKg,
    lppCapacityKg,
    ppEfficiency,
    lppEfficiency,
    hasPp,
    hasLpp,
  };
}

/**
 * Computes production variance / gap as (Done - Planned):
 * positive (+) means surplus over target; negative (-) means shortfall.
 */
export function computeProductionGapKg(doneKg: number, plannedKg: number): number {
  return round2((Number(doneKg) || 0) - (Number(plannedKg) || 0));
}

export function formatSignedKg(value: number): string {
  if (!Number.isFinite(value) || value === 0) return "0";
  return value > 0 ? `+${value.toLocaleString()}` : value.toLocaleString();
}

export interface PostProductionShiftInfo {
  id: string;
  name: string;
  isNightShift?: boolean | null;
}

export interface PostProductionPlanLike {
  id: string;
  shiftId: string;
  recipeQuality: string;
  plannedQtyKg?: number | null;
  isDayNight?: boolean | null;
  shift?: PostProductionShiftInfo | null;
}

export interface PostProductionRecordLike {
  id?: string;
  shiftId: string;
  status?: string | null;
  operatorName?: string | null;
  operatorId?: string | null;
  entries?: unknown;
  shift?: PostProductionShiftInfo | null;
}

export interface PostProductionShiftBreakdown {
  dayDoneKg: number;
  nightDoneKg: number;
  dayWasteKg: number;
  nightWasteKg: number;
}

export interface NormalizedPostProductionEntry {
  id: string;
  planId: string;
  recipeQuality: string;
  plannedProductionKg: number;
  originalPlannedKg: number;
  carryoverDoneKg: number;
  carryoverWasteKg: number;
  productionDoneKg: number | "";
  gapKg: number;
  wasteKg: number | "";
  wastePercent: number | "";
  netProductionKg: number;
  remarks: string;
  isDayNight: boolean;
  shiftId: string;
  shiftName: string;
  shiftBreakdown?: PostProductionShiftBreakdown;
}

const round2 = (v: number): number => Math.round((v + Number.EPSILON) * 100) / 100;

const normalizeQualityKey = (q: string | null | undefined): string =>
  (q || "").trim().toUpperCase();

export function isNightShiftEntry(
  shiftId: string | null | undefined,
  shiftName?: string | null,
  shifts?: PostProductionShiftInfo[]
): boolean {
  if (shiftId && shifts) {
    const found = shifts.find((s) => s.id === shiftId);
    if (found && typeof found.isNightShift === "boolean") {
      return found.isNightShift;
    }
    if (found?.name) {
      return /night|\bb\b|shift\s*b/i.test(found.name);
    }
  }
  const combined = `${shiftName || ""} ${shiftId || ""}`.trim();
  return /night|\bb\b|shift\s*b/i.test(combined);
}

export function resolveReadableShiftName(
  shiftId: string | null | undefined,
  shiftName?: string | null,
  isDayNight?: boolean | null,
  shifts?: PostProductionShiftInfo[]
): string {
  if (isDayNight) return "Day + Night (24h)";
  if (shiftId && shifts) {
    const found = shifts.find((s) => s.id === shiftId);
    if (found?.name) return found.name;
  }
  if (shiftName && shiftName.trim()) return shiftName.trim();
  return isNightShiftEntry(shiftId, shiftName, shifts) ? "Night" : "Day";
}

function toNumberOrEmpty(v: unknown): number | "" {
  if (v === undefined || v === null || v === "") return "";
  const n = Number(v);
  return Number.isFinite(n) ? n : "";
}

function findMatchingSavedEntry(
  savedEntries: any[],
  plan: PostProductionPlanLike,
  fallbackIndex?: number
): any | undefined {
  const qKey = normalizeQualityKey(plan.recipeQuality);
  const byId = savedEntries.find(
    (e) => (e?.planId && e.planId === plan.id) || (e?.id && e.id === plan.id)
  );
  if (byId) return byId;

  const byQuality = savedEntries.find(
    (e) => normalizeQualityKey(e?.recipeQuality) === qKey && qKey !== ""
  );
  if (byQuality) return byQuality;

  if (fallbackIndex !== undefined && savedEntries[fallbackIndex]) {
    const candidate = savedEntries[fallbackIndex];
    const candQ = normalizeQualityKey(candidate?.recipeQuality);
    if (!candQ || candQ === qKey) return candidate;
  }
  return undefined;
}

/**
 * Reconciles Post-Production rows for a single shift (Day or Night):
 * - Includes shift-specific plans plus continuous Day+Night (24h) runs.
 * - When viewing Night Shift on a `Day+Night (24h)` run, reduces Planned (KG) by
 *   Day Shift's already-completed Production Done (remaining target = max(0, original - dayDone))
 *   while exposing Day's Done & Waste carryover so totals and waste add cleanly across shifts.
 */
export function buildSingleShiftPostProductionEntries(params: {
  shiftId: string;
  shiftName?: string | null;
  allPlans: PostProductionPlanLike[];
  allPostProds: PostProductionRecordLike[];
  shifts?: PostProductionShiftInfo[];
}): { plans: PostProductionPlanLike[]; entries: NormalizedPostProductionEntry[] } {
  const { shiftId, shiftName, allPlans, allPostProds, shifts } = params;
  const isNight = isNightShiftEntry(shiftId, shiftName, shifts);

  const shiftPlans = allPlans.filter((p) => p.shiftId === shiftId);
  const otherContinuous = allPlans.filter((p) => Boolean(p.isDayNight) && p.shiftId !== shiftId);

  const seenQualities = new Set<string>();
  const dedupedPlans: PostProductionPlanLike[] = [];

  for (const p of [...shiftPlans, ...otherContinuous]) {
    const key = normalizeQualityKey(p.recipeQuality);
    if (!key || seenQualities.has(key)) continue;
    seenQualities.add(key);
    dedupedPlans.push(p);
  }

  const currentRecord = allPostProds.find((pp) => pp.shiftId === shiftId);
  const savedEntries = Array.isArray(currentRecord?.entries) ? (currentRecord.entries as any[]) : [];
  const otherRecords = allPostProds.filter((pp) => pp.shiftId !== shiftId);

  const entries: NormalizedPostProductionEntry[] = dedupedPlans.map((plan, idx) => {
    const isBoth = Boolean(plan.isDayNight);
    const originalPlannedKg = round2(Number(plan.plannedQtyKg) || 0);
    const matchingEntry = findMatchingSavedEntry(savedEntries, plan, idx);

    let carryoverDoneKg = 0;
    let carryoverWasteKg = 0;

    if (isBoth) {
      for (const otherRec of otherRecords) {
        const otherIsNight = isNightShiftEntry(otherRec.shiftId, otherRec.shift?.name, shifts);
        // Only carry Day -> Night forward for remaining Planned target; track other shift waste cleanly
        if (isNight && !otherIsNight) {
          const otherEntries = Array.isArray(otherRec.entries) ? (otherRec.entries as any[]) : [];
          const otherMatch = findMatchingSavedEntry(otherEntries, plan);
          carryoverDoneKg = round2(carryoverDoneKg + (Number(otherMatch?.productionDoneKg) || 0));
          carryoverWasteKg = round2(carryoverWasteKg + (Number(otherMatch?.wasteKg) || 0));
        }
      }
    }

    const plannedKg =
      isBoth && isNight ? Math.max(0, round2(originalPlannedKg - carryoverDoneKg)) : originalPlannedKg;

    const doneKg = toNumberOrEmpty(matchingEntry?.productionDoneKg);
    const wasteKg = toNumberOrEmpty(matchingEntry?.wasteKg);
    const numDone = Number(doneKg) || 0;
    const numWaste = Number(wasteKg) || 0;
    const gapKg = round2(numDone - plannedKg);
    const netKg = round2(numDone - numWaste);
    const wastePercent: number | "" =
      matchingEntry?.wastePercent !== undefined &&
      matchingEntry?.wastePercent !== null &&
      matchingEntry?.wastePercent !== ""
        ? Number(matchingEntry.wastePercent)
        : numDone > 0
        ? round2((numWaste / numDone) * 100)
        : "";

    return {
      id: plan.id,
      planId: plan.id,
      recipeQuality: plan.recipeQuality,
      plannedProductionKg: plannedKg,
      originalPlannedKg,
      carryoverDoneKg,
      carryoverWasteKg,
      productionDoneKg: doneKg,
      gapKg,
      wasteKg,
      wastePercent,
      netProductionKg: netKg,
      remarks: matchingEntry?.remarks || "",
      isDayNight: isBoth,
      shiftId: plan.shiftId,
      shiftName: resolveReadableShiftName(shiftId, shiftName, isBoth, shifts),
    };
  });

  return { plans: dedupedPlans, entries };
}

/**
 * Reconciles Post-Production rows for the `ALL (Day + Night 24h)` combined view:
 * - Shows all qualities across Day & Night together.
 * - For `Day+Night (24h)` (`isDayNight`) runs, sums Day + Night Production Done and
 *   Day + Night Waste together against the single 24h Planned Target.
 * - For single-shift runs, pulls strictly from that run's own shift record.
 */
export function buildAllShiftsPostProductionEntries(params: {
  allPlans: PostProductionPlanLike[];
  allPostProds: PostProductionRecordLike[];
  shifts?: PostProductionShiftInfo[];
}): { plans: any[]; entries: NormalizedPostProductionEntry[] } {
  const { allPlans, allPostProds, shifts } = params;

  const seenKeys = new Set<string>();
  const effectivePlans: any[] = [];

  for (const p of allPlans) {
    const qKey = normalizeQualityKey(p.recipeQuality);
    if (!qKey) continue;
    const isBoth = Boolean(p.isDayNight);
    const dedupKey = isBoth ? `BOTH::${qKey}` : `${p.shiftId}::${qKey}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);
    effectivePlans.push({
      ...p,
      isDayNight: isBoth,
      shiftName: resolveReadableShiftName(p.shiftId, p.shift?.name, isBoth, shifts),
    });
  }

  const entries: NormalizedPostProductionEntry[] = effectivePlans.map((plan) => {
    const originalPlannedKg = round2(Number(plan.plannedQtyKg) || 0);
    const isBoth = Boolean(plan.isDayNight);

    if (isBoth) {
      let dayDoneKg = 0;
      let nightDoneKg = 0;
      let dayWasteKg = 0;
      let nightWasteKg = 0;
      let hasAnyDone = false;
      let hasAnyWaste = false;
      const remarkParts: string[] = [];

      for (const rec of allPostProds) {
        const recEntries = Array.isArray(rec.entries) ? (rec.entries as any[]) : [];
        const m = findMatchingSavedEntry(recEntries, plan);
        if (!m) continue;
        const isNight = isNightShiftEntry(rec.shiftId, rec.shift?.name, shifts);

        if (m.productionDoneKg !== undefined && m.productionDoneKg !== null && m.productionDoneKg !== "") {
          hasAnyDone = true;
          const d = Number(m.productionDoneKg) || 0;
          if (isNight) nightDoneKg = round2(nightDoneKg + d);
          else dayDoneKg = round2(dayDoneKg + d);
        }
        if (m.wasteKg !== undefined && m.wasteKg !== null && m.wasteKg !== "") {
          hasAnyWaste = true;
          const w = Number(m.wasteKg) || 0;
          if (isNight) nightWasteKg = round2(nightWasteKg + w);
          else dayWasteKg = round2(dayWasteKg + w);
        }
        if (m.remarks && String(m.remarks).trim()) {
          remarkParts.push(`${isNight ? "Night" : "Day"}: ${String(m.remarks).trim()}`);
        }
      }

      const totalDone = hasAnyDone ? round2(dayDoneKg + nightDoneKg) : "";
      const totalWaste = hasAnyWaste ? round2(dayWasteKg + nightWasteKg) : "";
      const numDone = Number(totalDone) || 0;
      const numWaste = Number(totalWaste) || 0;
      const gapKg = round2(numDone - originalPlannedKg);
      const netKg = round2(numDone - numWaste);
      const wastePercent: number | "" = numDone > 0 ? round2((numWaste / numDone) * 100) : "";

      return {
        id: plan.id,
        planId: plan.id,
        recipeQuality: plan.recipeQuality,
        plannedProductionKg: originalPlannedKg,
        originalPlannedKg,
        carryoverDoneKg: dayDoneKg,
        carryoverWasteKg: dayWasteKg,
        productionDoneKg: totalDone,
        gapKg,
        wasteKg: totalWaste,
        wastePercent,
        netProductionKg: netKg,
        remarks: remarkParts.join(" | "),
        isDayNight: true,
        shiftId: plan.shiftId,
        shiftName: "Day + Night (24h)",
        shiftBreakdown: {
          dayDoneKg,
          nightDoneKg,
          dayWasteKg,
          nightWasteKg,
        },
      };
    }

    // Single-shift run in ALL view: match strictly within that shift's record
    const shiftRec = allPostProds.find((pp) => pp.shiftId === plan.shiftId);
    const shiftEntries = Array.isArray(shiftRec?.entries) ? (shiftRec.entries as any[]) : [];
    const matchingEntry = findMatchingSavedEntry(shiftEntries, plan);

    const doneKg = toNumberOrEmpty(matchingEntry?.productionDoneKg);
    const wasteKg = toNumberOrEmpty(matchingEntry?.wasteKg);
    const numDone = Number(doneKg) || 0;
    const numWaste = Number(wasteKg) || 0;
    const gapKg = round2(numDone - originalPlannedKg);
    const netKg = round2(numDone - numWaste);
    const wastePercent: number | "" =
      matchingEntry?.wastePercent !== undefined &&
      matchingEntry?.wastePercent !== null &&
      matchingEntry?.wastePercent !== ""
        ? Number(matchingEntry.wastePercent)
        : numDone > 0
        ? round2((numWaste / numDone) * 100)
        : "";

    return {
      id: plan.id,
      planId: plan.id,
      recipeQuality: plan.recipeQuality,
      plannedProductionKg: originalPlannedKg,
      originalPlannedKg,
      carryoverDoneKg: 0,
      carryoverWasteKg: 0,
      productionDoneKg: doneKg,
      gapKg,
      wasteKg,
      wastePercent,
      netProductionKg: netKg,
      remarks: matchingEntry?.remarks || "",
      isDayNight: false,
      shiftId: plan.shiftId,
      shiftName: plan.shiftName,
    };
  });

  return { plans: effectivePlans, entries };
}
